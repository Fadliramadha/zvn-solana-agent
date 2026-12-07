// src/parser.js — regex intent parser (layer 1 of the 3-layer parser).
// Order in agent.js: regex commands -> LLM intent (if key set) -> regex fallback.
// Solana mints are base58, 32-44 chars, no 0/O/I/l.

export const MINT_RE = /[1-9A-HJ-NP-Za-km-z]{32,44}/;

export function isMint(text) {
  return new RegExp(`^${MINT_RE.source}$`).test((text || '').trim());
}

function tokenArg(raw) {
  const t = (raw || '').trim();
  if (isMint(t)) return { mint: t };
  return { symbol: t.toUpperCase() };
}

/**
 * Parse text into an intent:
 * { intent: 'price'|'movers'|'trending'|'newpools'|'research'|'watch'|'unwatch'|'watchlist'|'help'|'unknown',
 *   symbol?, mint?, limit?, threshold?, kind? }
 */
export function parseWithRegex(text) {
  const t = (text || '').trim();
  let m;

  // --- explicit commands ---
  if ((m = t.match(/^\/(?:price|harga)\s+(\S+)$/i))) return { intent: 'price', ...tokenArg(m[1]) };
  if ((m = t.match(/^\/(?:research|riset|info)\s+(\S+)$/i))) return { intent: 'research', ...tokenArg(m[1]) };
  if (/^\/(?:movers|gainers|losers)\b/i.test(t)) return { intent: 'movers', limit: 5 };
  if (/^\/(?:trending|hot)\b/i.test(t)) return { intent: 'trending', limit: 5 };
  if (/^\/(?:newpools|new|launch|launches)\b/i.test(t)) return { intent: 'newpools', limit: 5 };
  if (/^\/(?:radar|scan)\b/i.test(t)) return { intent: 'radar', limit: 5 };
  if (/^\/(?:brief|ringkasan|digest)\b/i.test(t)) return { intent: 'brief' };
  if ((m = t.match(/^\/(?:watch|pantau)\s+(\S+)\s+drain(?:\s+(\d+(?:\.\d+)?))?/i))) {
    return { intent: 'watch', ...tokenArg(m[1]), threshold: m[2] ? Number(m[2]) : 30, kind: 'liquidity' };
  }
  if ((m = t.match(/^\/(?:watch|pantau)\s+(\S+)\s+(\d+(?:\.\d+)?)\s*(price|harga|liquidity|liq|likuiditas)?/i))) {
    const kind = /liq|likuiditas/i.test(m[3] || '') ? 'liquidity' : 'price';
    return { intent: 'watch', ...tokenArg(m[1]), threshold: Number(m[2]), kind };
  }
  if ((m = t.match(/^\/(?:unwatch|stop)\s+(\S+)$/i))) return { intent: 'unwatch', ...tokenArg(m[1]) };
  if (/^\/(?:watchlist|watches|list)\b/i.test(t)) return { intent: 'watchlist' };
  if (/^\/(?:help|start)\b/i.test(t)) return { intent: 'help' };

  // --- bare mint address pasted alone -> research it ---
  if (isMint(t)) return { intent: 'research', mint: t };

  // --- natural language (English + Indonesian) ---
  if ((m = t.match(new RegExp(`(${MINT_RE.source})`)))) {
    if (/research|riset|info|liquidity|likuiditas|pool|safe|rug|detail/i.test(t)) return { intent: 'research', mint: m[1] };
    if (/price|harga|worth/i.test(t)) return { intent: 'price', mint: m[1] };
    return { intent: 'research', mint: m[1] };
  }
  if ((m = t.match(/(?:price of|harga)\s+([A-Za-z0-9]{2,12})/i)) || (m = t.match(/([A-Za-z0-9]{2,12})\s+(?:price|berapa|harganya)/i))) {
    return { intent: 'price', symbol: m[1].toUpperCase() };
  }
  if ((m = t.match(/(?:research|riset|tell me about|info)\s+([A-Za-z0-9]{2,12})/i))) {
    return { intent: 'research', symbol: m[1].toUpperCase() };
  }
  if (/trending|hot pools|pool.*(ramai|panas)/i.test(t)) return { intent: 'trending', limit: 5 };
  if (/new pools|new launches|pool baru|launch baru|token baru/i.test(t)) return { intent: 'newpools', limit: 5 };
  if (/radar|scan.*pool|pool.*(aman|risk|risiko)/i.test(t)) return { intent: 'radar', limit: 5 };
  if (/brief|ringkasan|digest|summary.*today|hari ini/i.test(t)) return { intent: 'brief' };
  if (/movers|gainers|losers|paling naik|paling turun|top (?:gainers|losers)/i.test(t)) return { intent: 'movers', limit: 5 };
  if ((m = t.match(/(?:watch|pantau|alert)\s+([A-Za-z0-9]{2,12}|\S{32,44})(?:\s+(?:if|kalau|jika))?\s*(?:moves?|naik|turun|bergerak)?\s*(\d+(?:\.\d+)?)\s*%/i))) {
    return { intent: 'watch', ...tokenArg(m[1]), threshold: Number(m[2]), kind: /liq|likuiditas/i.test(t) ? 'liquidity' : 'price' };
  }
  return { intent: 'unknown' };
}
