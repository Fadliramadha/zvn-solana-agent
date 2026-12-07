// src/watch.js — watch/alert state + periodic checks.
// Watches persist in data/watches.json. A watch fires when the token's
// price OR deepest-pool liquidity moves >= threshold % from the reference
// value captured when the watch was created; the reference then resets.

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

export function addWatch({ symbol, mint, threshold, kind = 'price' }) {
  if (kind === 'liquidity' && !mint) {
    return 'Liquidity watches need a mint address (pool data is per-mint). Use: /watch <mint> <pct> liquidity';
  }
  const watches = loadWatches();
  const existing = watches.find((w) => (mint ? w.mint === mint : w.symbol === symbol) && w.kind === kind);
  if (existing) {
    existing.threshold = threshold;
    saveWatches(watches);
    return `Watch updated: ${label(existing)} ${kind} alert at ≥${threshold}%.`;
  }
  const w = { symbol: symbol || null, mint: mint || null, threshold, kind, baseValue: null, createdAt: new Date().toISOString() };
  watches.push(w);
  saveWatches(watches);
  return `Watch active: ${label(w)} — alert when ${kind} moves ≥${threshold}% from now.`;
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

/** One check round over all watches. Returns alert strings. */
export async function checkWatches() {
  const watches = loadWatches();
  if (watches.length === 0) return [];
  const alerts = [];
  for (const w of watches) {
    let value;
    try {
      value = await currentValue(w);
    } catch {
      continue; // transient API error: skip this round, keep the watch
    }
    if (value === null || value === undefined) continue;
    if (w.baseValue === null || w.baseValue === undefined) {
      w.baseValue = value;
      continue;
    }
    const change = ((value - w.baseValue) / w.baseValue) * 100;
    if (Math.abs(change) >= w.threshold) {
      const dir = change >= 0 ? 'UP' : 'DOWN';
      alerts.push(
        `ALERT ${label(w)} ${w.kind} ${dir} ${change >= 0 ? '+' : ''}${change.toFixed(2)}% ` +
        `(threshold ${w.threshold}%) — now ${w.kind === 'price' ? '$' : '$'}${Number(value).toLocaleString('en-US', { maximumFractionDigits: 6 })}`
      );
      w.baseValue = value;
    }
  }
  saveWatches(watches);
  return alerts;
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
