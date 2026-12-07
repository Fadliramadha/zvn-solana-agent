// src/radar.js — new-pool radar with a transparent initial-risk score.
//
// Every new Solana pool (< 6h old) is scored 0-9 from five components that
// are printed alongside the score, so the number is always explainable
// from the data — never a black box:
//
//   liquidity depth   reserve >= $50k -> 3 | >= $10k -> 2 | >= $5k -> 1 | else 0
//   activity vs depth volume1h / liquidity >= 0.5 -> 2 | >= 0.1 -> 1 | else 0
//   trade count 1h    txns >= 100 -> 2 | >= 20 -> 1 | else 0
//   survived 1st hour age >= 60m -> 1 | else 0
//   price data        base token USD price present -> 1 | else 0
//
// Risk label: >= 6 lower initial risk | 4-5 medium | <= 3 high.
// Pools under the $5k liquidity floor are flagged "thin" and excluded from
// the pass list regardless of score: a pool you cannot exit is not a
// candidate, however active it looks.

import { getNewPoolsDeep } from './coingecko.js';

export const RADAR_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export const RADAR_MIN_LIQUIDITY_USD = 5_000;

export function ageMinutes(createdAt, now = Date.now()) {
  if (!createdAt) return null;
  const ms = now - new Date(createdAt).getTime();
  return Number.isNaN(ms) || ms < 0 ? null : ms / 60000;
}

/** Score one pool. Returns { score, max, label, thin, components[] }. */
export function scorePool(pool, now = Date.now()) {
  const liq = pool.reserveUsd ?? 0;
  const vol1h = pool.volume1hUsd ?? 0;
  const txns1h = pool.txns1h ?? 0;
  const ageMin = ageMinutes(pool.createdAt, now);
  const ratio = liq > 0 ? vol1h / liq : 0;

  const components = [
    {
      name: 'liquidity',
      points: liq >= 50_000 ? 3 : liq >= 10_000 ? 2 : liq >= 5_000 ? 1 : 0,
      max: 3,
      detail: `$${Math.round(liq).toLocaleString('en-US')}`,
    },
    {
      name: 'vol/liq 1h',
      points: ratio >= 0.5 ? 2 : ratio >= 0.1 ? 1 : 0,
      max: 2,
      detail: ratio.toFixed(2),
    },
    {
      name: 'txns 1h',
      points: txns1h >= 100 ? 2 : txns1h >= 20 ? 1 : 0,
      max: 2,
      detail: String(txns1h),
    },
    {
      name: 'age',
      points: ageMin !== null && ageMin >= 60 ? 1 : 0,
      max: 1,
      detail: ageMin === null ? '?' : ageMin < 60 ? `${Math.floor(ageMin)}m` : `${(ageMin / 60).toFixed(1)}h`,
    },
    {
      name: 'price data',
      points: pool.baseTokenPriceUsd ? 1 : 0,
      max: 1,
      detail: pool.baseTokenPriceUsd ? 'yes' : 'no',
    },
  ];

  const score = components.reduce((s, c) => s + c.points, 0);
  const max = components.reduce((s, c) => s + c.max, 0);
  const thin = liq < RADAR_MIN_LIQUIDITY_USD;
  const label = thin ? 'thin liquidity' : score >= 6 ? 'lower initial risk' : score >= 4 ? 'medium risk' : 'high risk';
  return { score, max, label, thin, ageMin, components };
}

/**
 * Scan new pools: fetch `pages` pages, keep pools younger than 6h,
 * score each, split into pass (liquidity >= floor) and thin.
 */
export async function runRadar({ pages = 3, now = Date.now() } = {}) {
  const pools = await getNewPoolsDeep(pages);
  const fresh = pools
    .map((p) => ({ pool: p, ...scorePool(p, now) }))
    .filter((r) => r.ageMin !== null && r.ageMin * 60000 <= RADAR_MAX_AGE_MS);
  const pass = fresh
    .filter((r) => !r.thin)
    .sort((a, b) => b.score - a.score || (b.pool.reserveUsd || 0) - (a.pool.reserveUsd || 0));
  const thin = fresh.filter((r) => r.thin);
  return { scanned: pools.length, fresh: fresh.length, pass, thin };
}
