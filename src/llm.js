// src/llm.js — optional LLM intent hook (OpenAI-compatible chat completions).
// Without UNO_ROUTER_API_KEY both functions return null and the agent uses
// the regex parser only. Never hardcode keys here.

const ENDPOINT = 'https://api.unorouter.com/v1/chat/completions';

export function llmAvailable() {
  return Boolean(process.env.UNO_ROUTER_API_KEY);
}

function model() {
  return process.env.UNO_ROUTER_MODEL || 'Nous step-3.7-flash:free';
}

/**
 * Natural language -> structured intent, or null when unavailable/failed.
 * Intents: price | movers | trending | newpools | research | watch | unknown
 */
export async function parseIntentWithLlm(text) {
  const key = process.env.UNO_ROUTER_API_KEY;
  if (!key) return null;
  const system = [
    'You are an intent parser for a Solana token-monitoring agent. Reply with ONLY valid JSON.',
    'Format: {"intent":"price|movers|trending|newpools|research|watch|unknown","symbol":"SOL","mint":"<base58 32-44>","limit":5,"threshold":25,"kind":"price|liquidity"}',
    'price: user asks the price of one token (symbol or mint).',
    'movers: top gainers/losers in the Solana ecosystem.',
    'trending: trending onchain pools on Solana.',
    'newpools: newest launched pools/tokens on Solana.',
    'research: deeper look at one token (liquidity, volume, pool age).',
    'watch: alert when a token moves X%. kind=liquidity if they mention liquidity, else price.',
    'unknown: anything else.',
  ].join('\n');
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: model(),
        messages: [{ role: 'system', content: system }, { role: 'user', content: text }],
        temperature: 0,
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const raw = json?.choices?.[0]?.message?.content;
    if (!raw) return null;
    return JSON.parse(raw.trim().replace(/^```json\n?/, '').replace(/\n?```$/, ''));
  } catch {
    return null;
  }
}

/** Short natural-language summary of raw data (numbers must come from the data). */
export async function summarizeWithLlm(question, dataText) {
  const key = process.env.UNO_ROUTER_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: model(),
        messages: [
          { role: 'system', content: 'You are a Solana market assistant. Answer briefly in English using only the numbers given; never invent prices. Max 5 sentences.' },
          { role: 'user', content: `Question: ${question}\nData:\n${dataText}` },
        ],
        temperature: 0.3,
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}
