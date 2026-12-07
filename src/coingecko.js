// src/coingecko.js — CoinGecko market data + onchain (GeckoTerminal) client.
// Node 20+ built-in fetch, no HTTP dependency.
//
// Keyless dev mode: public endpoints work without a key (lower rate limits).
// With COINGECKO_API_KEY set (Analyst plan), market calls use
// pro-api.coingecko.com + x-cg-pro-api-key, and onchain calls can switch to
// CoinGecko's keyed onchain endpoints with USE_CG_ONCHAIN=1.
// COINGECKO_BASE_URL overrides the market base URL (e.g. a local proxy).

const KEY = process.env.COINGECKO_API_KEY || '';
const CG_BASE = process.env.COINGECKO_BASE_URL
  || (KEY ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3');
const USE_CG_ONCHAIN = process.env.USE_CG_ONCHAIN === '1' && KEY;
const GT_BASE = USE_CG_ONCHAIN
  ? 'https://pro-api.coingecko.com/api/v3/onchain'
  : 'https://api.geckoterminal.com/api/v2';

function headers() {
  const h = { Accept: 'application/json' };
  if (KEY) {
    // Pro host expects x-cg-pro-api-key; the public host expects x-cg-demo-api-key.
    if (CG_BASE.includes('pro-api')) h['x-cg-pro-api-key'] = KEY;
    else h['x-cg-demo-api-key'] = KEY;
  }
  return h;
}

async function getJson(base, path, params = {}) {
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  let res;
  try {
    res = await fetch(url, { headers: headers() });
  } catch (err) {
    throw new Error(`Network error calling ${path}: ${err.message}`);
  }
  if (res.status === 429) {
    const retry = res.headers.get('retry-after');
    throw new Error(
      `Rate limited (429) on ${path}${retry ? `, retry after ${retry}s` : ''}. ` +
      (KEY ? 'Your plan quota may be exhausted.' : 'Keyless mode has low limits — set COINGECKO_API_KEY for higher limits.')
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`API ${res.status} ${path}: ${body.slice(0, 300)}`);
  }
  return res.json();
}

const cg = (path, params) => getJson(CG_BASE, path, params);
const gt = (path, params) => getJson(GT_BASE, path, params);

// ---------- market data ----------

// Fast path for well-known symbols; anything else goes through /search.
const KNOWN_IDS = {
  SOL: 'solana', USDC: 'usd-coin', USDT: 'tether', JUP: 'jupiter-exchange-solana',
  RAY: 'raydium', BONK: 'bonk', WIF: 'dogwifcoin', PYTH: 'pyth-network',
  JTO: 'jito-governance-token', ORCA: 'orca', MSOL: 'msol', JITOSOL: 'jito-staked-sol',
};

/** Resolve a ticker symbol to a CoinGecko coin id (prefers Solana-platform coins). */
export async function resolveCoinId(symbol) {
  const sym = symbol.toUpperCase();
  if (KNOWN_IDS[sym]) return KNOWN_IDS[sym];
  const data = await cg('/search', { query: sym });
  const coins = data?.coins || [];
  const exact = coins.filter((c) => c.symbol?.toUpperCase() === sym);
  if (exact.length === 0) return null;
  // Prefer the best-ranked exact match.
  exact.sort((a, b) => (a.market_cap_rank ?? 1e9) - (b.market_cap_rank ?? 1e9));
  return exact[0].id;
}

/** Price + 24h change + market cap + 24h volume for a coin id. */
export async function getPriceById(id) {
  const data = await cg('/simple/price', {
    ids: id, vs_currencies: 'usd',
    include_24hr_change: 'true', include_market_cap: 'true', include_24hr_vol: 'true',
  });
  return data?.[id] || null;
}

/** Price by ticker symbol (resolves the coin id first). */
export async function getPriceBySymbol(symbol) {
  const id = await resolveCoinId(symbol);
  if (!id) return null;
  const price = await getPriceById(id);
  return price ? { id, symbol: symbol.toUpperCase(), ...price } : null;
}

/** Price by Solana mint address (works for any SPL token CoinGecko tracks). */
export async function getPriceByMint(mint) {
  const data = await cg('/simple/token_price/solana', {
    contract_addresses: mint, vs_currencies: 'usd',
    include_24hr_change: 'true', include_market_cap: 'true', include_24hr_vol: 'true',
  });
  const entry = data?.[mint.toLowerCase()] || data?.[mint];
  return entry ? { mint, ...entry } : null;
}

/** Rich market row for one coin id (name, rank, 24h/7d change, supply). */
export async function getMarketRow(id) {
  const rows = await cg('/coins/markets', {
    vs_currency: 'usd', ids: id, price_change_percentage: '24h,7d',
  });
  return rows?.[0] || null;
}

const STABLE_SYMBOLS = new Set(['USDT', 'USDC', 'DAI', 'USDS', 'FDUSD', 'PYUSD', 'USDG', 'USD1', 'USDE', 'APXUSD', 'APYUSD', 'USDY', 'USDD', 'FRAX', 'LUSD', 'GUSD', 'SUSDS']);

/**
 * Solana-ecosystem movers: top 100 by market cap in the solana-ecosystem
 * category, stablecoins excluded, sorted client-side by 24h change.
 * (Server-side percent-change sorting surfaces microcap noise, so we sort
 * the liquid set ourselves — same lesson as the CMC build.)
 */
export async function getSolanaMovers(limit = 5) {
  const rows = await cg('/coins/markets', {
    vs_currency: 'usd', category: 'solana-ecosystem', order: 'market_cap_desc',
    per_page: 100, page: 1, price_change_percentage: '24h',
  });
  const liquid = rows.filter((r) => !STABLE_SYMBOLS.has(r.symbol?.toUpperCase())
    && r.price_change_percentage_24h !== null && r.price_change_percentage_24h !== undefined);
  const sorted = [...liquid].sort((a, b) => b.price_change_percentage_24h - a.price_change_percentage_24h);
  return { gainers: sorted.slice(0, limit), losers: sorted.slice(-limit).reverse(), universe: liquid.length };
}

// ---------- onchain (GeckoTerminal / CoinGecko onchain) ----------

function poolSummary(pool) {
  const a = pool.attributes || {};
  return {
    address: a.address,
    name: a.name,
    dex: pool.relationships?.dex?.data?.id || null,
    baseTokenPriceUsd: a.base_token_price_usd ? Number(a.base_token_price_usd) : null,
    reserveUsd: a.reserve_in_usd ? Number(a.reserve_in_usd) : null,
    volume24hUsd: a.volume_usd?.h24 ? Number(a.volume_usd.h24) : null,
    priceChange24h: a.price_change_percentage?.h24 ? Number(a.price_change_percentage.h24) : null,
    txns24h: a.transactions?.h24 ? (a.transactions.h24.buys || 0) + (a.transactions.h24.sells || 0) : null,
    createdAt: a.pool_created_at || null,
    baseTokenId: pool.relationships?.base_token?.data?.id || null,
  };
}

/** Trending Solana pools right now. */
export async function getTrendingPools(limit = 5) {
  const data = await gt('/networks/solana/trending_pools', { page: 1 });
  return (data?.data || []).slice(0, limit).map(poolSummary);
}

/** Newest Solana pools (fresh launches). */
export async function getNewPools(limit = 5) {
  const data = await gt('/networks/solana/new_pools', { page: 1 });
  return (data?.data || []).slice(0, limit).map(poolSummary);
}

/**
 * Onchain research for one mint: token metadata + its pools,
 * with the deepest pool (by USD reserve) highlighted.
 */
export async function getTokenResearch(mint) {
  const [tokenRes, poolsRes] = await Promise.all([
    gt(`/networks/solana/tokens/${mint}`),
    gt(`/networks/solana/tokens/${mint}/pools`, { page: 1 }),
  ]);
  const t = tokenRes?.data?.attributes || {};
  const pools = (poolsRes?.data || []).map(poolSummary)
    .sort((a, b) => (b.reserveUsd || 0) - (a.reserveUsd || 0));
  return {
    mint,
    name: t.name || null,
    symbol: t.symbol || null,
    priceUsd: t.price_usd ? Number(t.price_usd) : null,
    fdvUsd: t.fdv_usd ? Number(t.fdv_usd) : null,
    marketCapUsd: t.market_cap_usd ? Number(t.market_cap_usd) : null,
    totalReserveUsd: t.total_reserve_in_usd ? Number(t.total_reserve_in_usd) : null,
    volume24hUsd: t.volume_usd?.h24 ? Number(t.volume_usd.h24) : null,
    pools,
    deepestPool: pools[0] || null,
  };
}

/** Search onchain pools/tokens by text (name or symbol). */
export async function searchOnchain(query) {
  const data = await gt('/search/pools', { query, network: 'solana', page: 1 });
  return (data?.data || []).slice(0, 5).map(poolSummary);
}

export const config = { CG_BASE, GT_BASE, hasKey: Boolean(KEY), useCgOnchain: USE_CG_ONCHAIN };
