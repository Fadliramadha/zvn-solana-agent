// src/watch.js — watch/alert state + periodic checks.
// Watches persist in data/watches.json. Two alert kinds:
// - price: fires when price moves >= threshold % either way from the
//   reference captured at watch creation; reference then resets.
// - liquidity (drain watch): fires ONLY when the deepest pool's liquidity
//   DROPS >= threshold % from the baseline (default 30%) — the earliest
//   rug signal. Upward moves never fire it; they quietly raise the
//   baseline so a later drain is measured from the peak seen.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPriceByMint, getPriceBySymbol, getTokenResearch } from './coingecko.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = path.join(__dirname, '..', 'data', 'watches.json');

export function loadWatches() {
  try {
    if (!fs.existsSync(STATE_FILE)) return [];
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return [];
  }
}

export function saveWatches(watches) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(watches, null, 2));
}

function label(w) {
  return w.mint ? `${w.mint.slice(0, 6)}…${w.mint.slice(-4)}` : w.symbol;
}

export async function addWatch({ symbol, mint, threshold, kind = 'price' }) {
  if (kind === 'liquidity' && !mint) {
    return 'Liquidity drain watches need a mint address (pool data is per-mint). Use: /watch <mint> drain';
  }
  const watches = loadWatches();
  const existing = watches.find((w) => (mint ? w.mint === mint : w.symbol === symbol) && w.kind === kind);
  if (existing) {
    existing.threshold = threshold;
    saveWatches(watches);
    return `Watch updated: ${label(existing)} ${kind} alert at ≥${threshold}%.`;
  }
  const w = { symbol: symbol || null, mint: mint || null, threshold, kind, baseValue: null, createdAt: new Date().toISOString() };
  // Capture the baseline now so the first check round compares against a
  // real reference instead of silently spending a round on it.
  try {
    const v = await currentValue(w);
    if (v !== null && v !== undefined) {
      w.baseValue = v;
      w.baseAt = new Date().toISOString();
    }
  } catch { /* baseline deferred to first check round */ }
  watches.push(w);
  saveWatches(watches);
  const base = w.baseValue === null ? 'baseline pending first check' : `baseline $${Number(w.baseValue).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  return kind === 'liquidity'
    ? `Drain watch active: ${label(w)} — alert if deepest-pool liquidity drops ≥${threshold}% (${base}).`
    : `Watch active: ${label(w)} — alert when price moves ≥${threshold}% (${base}).`;
}

export function removeWatch({ symbol, mint }) {
  const before = loadWatches();
  const after = before.filter((w) => !(mint ? w.mint === mint : w.symbol === symbol));
  saveWatches(after);
  return after.length < before.length
    ? `Watch removed for ${mint ? label({ mint }) : symbol}.`
    : `No watch found for ${mint ? label({ mint }) : symbol}.`;
}

export function listWatches() {
  const watches = loadWatches();
  if (watches.length === 0) return 'No active watches. Add one: /watch SOL 10  or  /watch <mint> 25 liquidity';
  return ['Active watches:', ...watches.map((w) =>
    `- ${label(w)} ${w.kind} ≥${w.threshold}% (ref: ${w.baseValue === null ? 'pending first check' : w.baseValue})`)].join('\n');
}

async function currentValue(w) {
  if (w.kind === 'liquidity') {
    const r = await getTokenResearch(w.mint);
    return r.deepestPool?.reserveUsd ?? r.totalReserveUsd ?? null;
  }
  const p = w.mint ? await getPriceByMint(w.mint) : await getPriceBySymbol(w.symbol);
  return p?.usd ?? null;
}

/**
 * Pure alert evaluation (exported for tests/simulation).
 * Mutates w.baseValue per the kind's rules. Returns an alert string or null.
 */
export function evaluateWatch(w, value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return null;
  if (w.baseValue === null || w.baseValue === undefined) {
    w.baseValue = value;
    w.baseAt = new Date().toISOString();
    return null;
  }
  const change = ((value - w.baseValue) / w.baseValue) * 100;
  if (w.kind === 'liquidity') {
    if (change <= -w.threshold) {
      const alert =
        `LIQUIDITY DRAIN ${label(w)}: deepest-pool liquidity ${change.toFixed(2)}% ` +
        `($${Number(w.baseValue).toLocaleString('en-US', { maximumFractionDigits: 0 })} → $${Number(value).toLocaleString('en-US', { maximumFractionDigits: 0 })}, ` +
        `threshold -${w.threshold}%). Early rug signal — check the pool before trading.`;
      w.baseValue = value;
      w.baseAt = new Date().toISOString();
      return alert;
    }
    if (change > 0) { // measure future drains from the peak seen
      w.baseValue = value;
      w.baseAt = new Date().toISOString();
    }
    return null;
  }
  if (Math.abs(change) >= w.threshold) {
    const dir = change >= 0 ? 'UP' : 'DOWN';
    const alert =
      `ALERT ${label(w)} price ${dir} ${change >= 0 ? '+' : ''}${change.toFixed(2)}% ` +
      `(threshold ${w.threshold}%) — now $${Number(value).toLocaleString('en-US', { maximumFractionDigits: 6 })}`;
    w.baseValue = value;
    w.baseAt = new Date().toISOString();
    return alert;
  }
  return null;
}

/** One check round over all watches. Returns alert strings. */
export async function checkWatches() {
  const detailed = await checkWatchesDetailed();
  return detailed.map((d) => d.alert);
}

/**
 * One check round returning structured alerts: [{ key, alert }].
 * key = `${kind}:${mint || symbol}` — used by the Telegram bot to route
 * each alert to the chat(s) that registered that watch.
 */
export async function checkWatchesDetailed() {
  const watches = loadWatches();
  if (watches.length === 0) return [];
  // Watches evaluated in parallel: sequential rounds blew past 300s on
  // slow-upstream days (each research = 2 calls x 60s timeout + retry).
  const results = await Promise.all(watches.map(async (w) => {
    let value;
    try {
      value = await currentValue(w);
    } catch {
      return null; // transient API error: skip this round, keep the watch
    }
    const alert = evaluateWatch(w, value);
    return alert ? { key: `${w.kind}:${w.mint || w.symbol}`, alert } : null;
  }));
  saveWatches(watches);
  return results.filter(Boolean);
}

/** Periodic checks. onAlert(text) per alert. */
export function startWatcher({ intervalMs = 60_000, onAlert = console.log } = {}) {
  const timer = setInterval(async () => {
    try {
      const alerts = await checkWatches();
      for (const a of alerts) onAlert(a);
    } catch (err) {
      console.error('[watch] check failed:', err.message);
    }
  }, intervalMs);
  timer.unref?.();
  return timer;
}
