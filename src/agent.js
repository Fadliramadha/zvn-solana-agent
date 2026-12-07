// src/agent.js — agent logic: natural text -> CoinGecko/onchain data -> answer.
// Parse order (3 layers): (1) regex commands, (2) LLM intent when a key is
// set, (3) regex fallback. Works fully without an LLM key.

import * as cg from './coingecko.js';
import { parseWithRegex } from './parser.js';
import { parseIntentWithLlm, summarizeWithLlm } from './llm.js';

export const HELP_TEXT = [
  'Zvn Solana Agent — monitors Solana long-tail tokens with live CoinGecko market + onchain DEX data.',
  '',
  'Commands:',
  '/price <symbol|mint> — price, 24h %, market cap, volume. Ex: /price SOL',
  '/research <symbol|mint> — price, deepest pool liquidity, 24h volume, pool age',
  '/movers — Solana ecosystem gainers & losers (24h)',
  '/trending — trending Solana pools now',
  '/newpools — newest Solana pool launches',
  '/watch <symbol|mint> <pct> [price|liquidity] — alert on a ≥pct move. Ex: /watch BONK 25',
  '/watchlist — active watches',
  '/unwatch <symbol|mint> — stop watching',
  '/help — this help',
  '',
  'Natural language works too: "SOL price?", "trending pools", "research <mint>", or just paste a mint address.',
].join('\n');

// Adaptive USD formatting (reused from the CMC build): sub-cent prices keep
// significant digits instead of collapsing to $0.00.
export function fmtUsd(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '-';
  const v = Number(n);
  if (v !== 0 && Math.abs(v) < 0.01) return '$' + v.toPrecision(3);
  return '$' + v.toLocaleString('en-US', { maximumFractionDigits: 2 });
}
export function fmtPct(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '-';
  const sign = n >= 0 ? '+' : '';
  return `${sign}${Number(n).toFixed(2)}%`;
}
export function fmtBig(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '-';
  const v = Number(n);
  if (v >= 1e12) return '$' + (v / 1e12).toFixed(2) + 'T';
  if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  return fmtUsd(v);
}
function fmtAge(iso) {
  if (!iso) return '-';
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms) || ms < 0) return '-';
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
function shortMint(mint) {
  return mint ? `${mint.slice(0, 6)}…${mint.slice(-4)}` : '-';
}

// ---------- formatters ----------

export function formatPrice(p, label) {
  if (!p) return `No CoinGecko price found for ${label}. Try a mint address for long-tail tokens.`;
  return [
    `${label}`,
    `Price: ${fmtUsd(p.usd)}`,
    `24h: ${fmtPct(p.usd_24h_change)}`,
    `Market cap: ${fmtBig(p.usd_market_cap)}`,
    `Volume 24h: ${fmtBig(p.usd_24h_vol)}`,
  ].join('\n');
}

export function formatMovers({ gainers, losers, universe }) {
  const g = gainers.map((c) => `  ▲ ${c.symbol.toUpperCase()} ${fmtPct(c.price_change_percentage_24h)} — ${fmtUsd(c.current_price)} (MC ${fmtBig(c.market_cap)})`);
  const l = losers.map((c) => `  ▼ ${c.symbol.toUpperCase()} ${fmtPct(c.price_change_percentage_24h)} — ${fmtUsd(c.current_price)} (MC ${fmtBig(c.market_cap)})`);
  return [`Solana ecosystem movers 24h (top ${universe} by market cap, stablecoins excluded):`, '', 'Gainers:', ...g, '', 'Losers:', ...l].join('\n');
}

export function formatPools(pools, title) {
  if (!pools.length) return `${title}: no pools returned.`;
  return [title, ...pools.map((p, i) =>
    `${i + 1}. ${p.name || shortMint(p.address)} [${p.dex || '?'}] — liq ${fmtBig(p.reserveUsd)} | vol24h ${fmtBig(p.volume24hUsd)} | 24h ${fmtPct(p.priceChange24h)} | txns ${p.txns24h ?? '-'} | age ${fmtAge(p.createdAt)}`
  )].join('\n');
}

export function formatResearch(r) {
  const d = r.deepestPool;
  return [
    `${r.name || 'Unknown token'} (${r.symbol || '?'}) — ${shortMint(r.mint)}`,
    `Price: ${fmtUsd(r.priceUsd)}`,
    `Market cap: ${fmtBig(r.marketCapUsd)} | FDV: ${fmtBig(r.fdvUsd)}`,
    `Volume 24h: ${fmtBig(r.volume24hUsd)}`,
    `Total liquidity (all pools): ${fmtBig(r.totalReserveUsd)} across ${r.pools.length} pool(s)`,
    d
      ? `Deepest pool: ${d.name || shortMint(d.address)} [${d.dex || '?'}] — liq ${fmtBig(d.reserveUsd)}, vol24h ${fmtBig(d.volume24hUsd)}, age ${fmtAge(d.createdAt)}`
      : 'Deepest pool: none found',
  ].join('\n');
}

// ---------- intent execution ----------

async function researchBySymbol(symbol) {
  const id = await cg.resolveCoinId(symbol);
  if (!id) return `Symbol ${symbol} not found on CoinGecko. Try /research <mint> for long-tail tokens.`;
  const row = await cg.getMarketRow(id);
  if (!row) return `No market data for ${symbol}.`;
  const lines = [
    `${row.name} (${row.symbol.toUpperCase()}) — rank #${row.market_cap_rank ?? '-'}`,
    `Price: ${fmtUsd(row.current_price)}`,
    `24h: ${fmtPct(row.price_change_percentage_24h)} | 7d: ${fmtPct(row.price_change_percentage_7d_in_currency)}`,
    `Market cap: ${fmtBig(row.market_cap)} | FDV: ${fmtBig(row.fully_diluted_valuation)}`,
    `Volume 24h: ${fmtBig(row.total_volume)}`,
    'Tip: /research <mint> adds onchain pool liquidity + pool age.',
  ];
  return lines.join('\n');
}

export async function runIntent(intent, { onWatch, onUnwatch, onWatchlist } = {}) {
  switch (intent.intent) {
    case 'price': {
      if (intent.mint) return formatPrice(await cg.getPriceByMint(intent.mint), `Mint ${shortMint(intent.mint)}`);
      return formatPrice(await cg.getPriceBySymbol(intent.symbol), intent.symbol);
    }
    case 'movers':
      return formatMovers(await cg.getSolanaMovers(intent.limit || 5));
    case 'trending':
      return formatPools(await cg.getTrendingPools(intent.limit || 5), 'Trending Solana pools:');
    case 'newpools':
      return formatPools(await cg.getNewPools(intent.limit || 5), 'Newest Solana pools:');
    case 'research': {
      if (intent.mint) return formatResearch(await cg.getTokenResearch(intent.mint));
      return researchBySymbol(intent.symbol);
    }
    case 'watch':
      return onWatch ? onWatch(intent) : 'Watch is not available in this mode.';
    case 'unwatch':
      return onUnwatch ? onUnwatch(intent) : 'Unwatch is not available in this mode.';
    case 'watchlist':
      return onWatchlist ? onWatchlist() : 'Watchlist is not available in this mode.';
    case 'help':
      return HELP_TEXT;
    default:
      return 'I did not understand that. Try /help, or ask: "SOL price?", "trending pools", "research <mint>".';
  }
}

/** Main entry: raw text -> answer. */
export async function handleMessage(text, callbacks = {}) {
  const clean = (text || '').trim();
  if (!clean) return 'Send a question or command, e.g. /price SOL';
  let intent = parseWithRegex(clean);
  if (intent.intent === 'unknown') {
    const llmIntent = await parseIntentWithLlm(clean);
    if (llmIntent?.intent && llmIntent.intent !== 'unknown') intent = llmIntent;
  }
  if (intent.intent === 'unknown') return 'I did not understand that. Try /help for commands.';
  try {
    const answer = await runIntent(intent, callbacks);
    if (['price', 'movers', 'trending', 'newpools', 'research'].includes(intent.intent)) {
      const summary = await summarizeWithLlm(clean, answer);
      if (summary) return summary;
    }
    return answer;
  } catch (err) {
    return `Data fetch failed: ${err.message}`;
  }
}
