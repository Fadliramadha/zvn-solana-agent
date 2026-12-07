// src/coingecko.js — CoinGecko market data + onchain DEX client.
// Node 20+ built-in fetch, no HTTP dependency.
//
// Modes:
// 1. Keyed via local proxy (recommended for the hackathon build): run the
//    connector helper `cg.py serve --port 8792`, then set
//    COINGECKO_BASE_URL=http://127.0.0.1:8792/api/v3. The proxy injects the
//    Analyst key from the Secure Vault; this code sends no key and the key
//    never enters the repo. Market + onchain calls both go through it.
// 2. Keyed direct: COINGECKO_API_KEY set -> pro-api.coingecko.com with
//    x-cg-pro-api-key.
// 3. Keyless dev: public api.coingecko.com + public GeckoTerminal API.
//
// Onchain calls use CoinGecko's keyed onchain endpoints
// (/api/v3/onchain/networks/solana/...) whenever a keyed path is available,
// and fall back to the public GeckoTerminal API if the keyed path fails
// (e.g. proxy down). Set USE_CG_ONCHAIN=0 to force the public API.

const KEY = process.env.COINGECKO_API_KEY || '';
const CG_BASE = process.env.COINGECKO_BASE_URL
  || (KEY ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3');
const VIA_PROXY = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(CG_BASE);
const KEYED = Boolean(KEY) || VIA_PROXY;
const USE_CG_ONCHAIN = KEYED && process.env.USE_CG_ONCHAIN !== '0';
const GT_PUBLIC = 'https://api.geckoterminal.com/api/v2';
const GT_BASE = USE_CG_ONCHAIN ? `${CG_BASE}/onchain` : GT_PUBLIC;

// Set when a keyed onchain call had to fall back to the public API.
export const onchainState = { fallbackUsed: false, lastFallbackAt: null };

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
    // Hard timeout: a hung upstream must fail fast so callers (bot watch
    // checks, onchain fallback) can move on instead of stalling minutes.
    // 60s: cold /coins/markets category queries have been observed at
    // 40-90s on the keyed path; the proxy cache absorbs repeats.
    res = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(60_000) });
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

const cg = async (path, params) => {
  try {
    return await getJson(CG_BASE, path, params);
  } catch (err) {
    // One retry on transient upstream failures (5xx / network). The
    // keyed markets endpoint flakes under load; a single retry absorbs
    // most of it. 429s are never retried.
    if (/API 5\d\d|Network error/.test(err.message)) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        return await getJson(CG_BASE, path, params);
      } catch (retryErr) {
        if (VIA_PROXY && /Network error/.test(retryErr.message)) {
          return getJson('https://api.coingecko.com/api/v3', path, params);
        }
        throw retryErr;
      }
    }
    // Proxy down: market data still answers keyless from the public host.
    if (VIA_PROXY && /Network error/.test(err.message)) {
      return getJson('https://api.coingecko.com/api/v3', path, params);
    }
    throw err;
  }
};

// Onchain GET with fallback: keyed CoinGecko onchain first, public
// GeckoTerminal if the keyed path errors (proxy down, 5xx, network).
async function gt(path, params) {
  if (!USE_CG_ONCHAIN) return getJson(GT_PUBLIC, path, params);
  try {
    return await getJson(GT_BASE, path, params);
  } catch (err) {
    onchainState.fallbackUsed = true;
    onchainState.lastFallbackAt = new Date().toISOString();
    return getJson(GT_PUBLIC, path, params);
  }
}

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
  const txns = (w) => (a.transactions?.[w] ? (a.transactions[w].buys || 0) + (a.transactions[w].sells || 0) : null);
  return {
    address: a.address,
    name: a.name,
    dex: pool.relationships?.dex?.data?.id || null,
    baseTokenPriceUsd: a.base_token_price_usd ? Number(a.base_token_price_usd) : null,
    reserveUsd: a.reserve_in_usd ? Number(a.reserve_in_usd) : null,
    volume1hUsd: a.volume_usd?.h1 ? Number(a.volume_usd.h1) : null,
    volume24hUsd: a.volume_usd?.h24 ? Number(a.volume_usd.h24) : null,
    priceChange1h: a.price_change_percentage?.h1 ? Number(a.price_change_percentage.h1) : null,
    priceChange24h: a.price_change_percentage?.h24 ? Number(a.price_change_percentage.h24) : null,
    txns1h: txns('h1'),
    txns24h: txns('h24'),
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

/** New Solana pools across several pages (radar scans deeper than page 1). */
export async function getNewPoolsDeep(pages = 3) {
  // Pages fetched in parallel: sequential paging made /radar and /brief
  // take minutes on slow upstream days (each page ~30s uncached).
  const results = await Promise.all(
    Array.from({ length: pages }, (_, i) => gt('/networks/solana/new_pools', { page: i + 1 })),
  );
  return results.flatMap((data) => (data?.data || []).map(poolSummary));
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

export const config = { CG_BASE, GT_BASE, hasKey: Boolean(KEY), keyed: KEYED, viaProxy: VIA_PROXY, useCgOnchain: USE_CG_ONCHAIN };
