# BUILD-LOG — Zvn Solana Agent (Long Tail)

## 2026-12-07 (scaffold + data layer)

Scaffold created at `~/workspace/hackathons/longtail-solana-agent/`,
ported from `cmc-market-agent` architecture (3-layer parser, watch engine,
adaptive sub-cent USD formatting). Node 24, ESM, no HTTP dependency.

### Files
- `package.json` — zvn-solana-agent 0.1.0; scripts: cli / start / check
- `src/coingecko.js` — market + onchain client (keyless dev; keyed upgrade)
- `src/parser.js` — regex intents incl. base58 mint detection (32–44 chars)
- `src/agent.js` — intent execution + formatters + HELP_TEXT
- `src/watch.js` — price/liquidity watches, persisted to data/watches.json
- `src/llm.js` — optional LLM intent/summary hook (UnoRouter)
- `src/cli.js` — REPL + one-shot mode (`node src/cli.js "/price SOL"`)
- `src/telegram.js` — Telegram bot (polling), alerts to watch-creating chats
- `.env.example`, `README.md`

### Endpoints verified live (keyless, 2026-12-07 ~23:55 WIB)
- `GET api.coingecko.com/api/v3/simple/price?ids=solana` → 200, SOL $60.32
- `GET api.coingecko.com/api/v3/coins/markets?category=solana-ecosystem` → 200
- `GET api.geckoterminal.com/api/v2/networks/solana/trending_pools` → 200
- `simple/token_price/solana` by mint → live (BONK $0.00000193)
- GT `networks/solana/tokens/{mint}` + `/pools` → live (BONK: 20 pools,
  deepest Orca Bonk/SOL $191.1K liq, age 220d)
- GT `networks/solana/new_pools` → live (pools aged 1m at test time)

### Live CLI test outputs (raw)
- `/price SOL` → Price $60.3, 24h −3.27%, MC $35.80B, vol $3.83B
- `/movers` → gainers GRASS +8.34%, MET +6.36%, FLUID +5.24%;
  losers STRK −16.25%, BP −8.64%, NVDAX −6.92% (universe: top 90 by MC)
- `/trending` → Blip/WBTC (pumpswap) liq $58.9K vol $1.76M; BITCOINER/WBTC
  +405.84% vol $4.13M age 15h
- `/research DezXAZ…B263` (BONK) → $0.00000193, MC $169.50M, total liq
  $1.31M / 20 pools, deepest Orca $191.1K age 220d
- `/newpools` → Nobby/SOL (pump-fun) liq $1.3K age 1m, etc.
- `/watch BONK 25` + `/watchlist` → persisted correctly
- Natural language "show me trending pools" → parsed + answered

### Fixes during build
- Movers initially surfaced yield-stables (APXUSD/APYUSD); stablecoin
  exclusion list extended. Category universe includes multi-chain coins
  (e.g. USDT) — handled by the same exclusion + MC ordering.

### Not yet / gaps
- CoinGecko Analyst key not yet applied for (access form closes 12 Dec
  23:59 UTC) — keyless rate limits apply until then; 429s surface as an
  honest error message.
- Telegram bot untested live (no bot token yet); code mirrors the proven
  CMC bot. Alert routing is session-scoped (chat set), not persisted.
- No demo video, no GitHub repo yet (separate steps with the user).
- Watch check interval 60s; liquidity watches need a mint (by design).

### Next steps
1. Submit CoinGecko Analyst access form (before 12 Dec 23:59 UTC).
2. Create GitHub repo + push; wire key via env, retest keyed onchain path.
3. Add scheduled research brief + per-chat persisted alert routing.
4. Record ≤3-min demo; submit on Superteam Earn before 15 Dec 23:59 UTC.
