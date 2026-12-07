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

## 2026-12-08 (keyed wiring + differentiators)

Analyst key connected via Secure Vault connector `custom.coingecko`.
Project wired to the key-injecting local proxy (`cg.py serve --port
8792`, `COINGECKO_BASE_URL=http://127.0.0.1:8792/api/v3`); the key never
enters the repo or the agent env. Onchain calls now default to
CoinGecko's keyed onchain endpoints whenever a keyed path exists, with
automatic fallback to the public GeckoTerminal API; market calls fall
back to the public keyless host if the proxy is down. `USE_CG_ONCHAIN=0`
forces the public onchain API.

### Keyed endpoints verified live (from the project CLI, via proxy)
- `GET /api/v3/simple/price` → SOL $60.09, 24h −3.74%, MC $35.70B
- `GET /api/v3/onchain/networks/solana/new_pools` (pages 1–3) → 60 pools,
  full attribute shape (reserve_in_usd, volume_usd.h1, transactions.h1,
  pool_created_at) — radar input
- `GET /api/v3/onchain/networks/solana/trending_pools` → 200 (via cg.py)
- Fallback proven with a dead proxy port: `/trending` answered from
  public GeckoTerminal, `/price SOL` from public keyless host ($60.14)

### New features
- `src/radar.js` — `/radar`: new pools <6h scored 0–9 from five printed
  components (liquidity 3, vol/liq 1h 2, txns 1h 2, survived 1h 1,
  price data 1); <$5K liquidity flagged thin + excluded. Live run:
  scanned 60, fresh 60, pass 3, thin 57; top HYO/SOL 7/9 ($26.1K liq,
  vol1h $54.5K, 437 txns), MINT/SOL 7/9.
- Drain watch — `/watch <mint> drain [pct]`: baseline captured at
  creation (BONK deepest pool $189,507.22 live); fires only on a
  ≥threshold% liquidity DROP; upward moves ratchet the baseline.
  `evaluateWatch()` exported pure; simulation (labeled): −35% →
  "LIQUIDITY DRAIN … -35.00% ($191,100 → $124,215)"; +10% → no alert,
  baseline ratchets; −10% → no alert. Live check round: no false alert.
- `/brief` — radar passers + movers top3 + spotlight with data reasons.
  Live run: HYO/SOL spotlight 7/9, movers GRASS +8.28% … STRK −19.33%.
- Parser: `/radar`, `/brief`, `/watch <mint> drain` + NL equivalents.

### Gaps remaining
- Telegram bot still untested live (no bot token); alert routing
  session-scoped.
- Radar age component rarely scores at scan time (new_pools pages are
  all minutes old — Solana launches constantly); honest by design.
- Demo video ≤3 min + Superteam Earn submission (deadline 15 Dec
  23:59 UTC) not yet done.

## 2026-12-08 (Telegram bot live)

Bot @zvn_solana_agent_bot (id 9008481444) created by the user via
BotFather; token connected through Secure Vault connector
`custom.telegram-bot` (helper `bin/tg.py`, verified getMe +
setMyCommands). The token never enters this repo/env/logs.

### Architecture (`bot.py`)
- Thin Python long-poller: getUpdates (timeout 25s), offset persisted
  in `data/bot-state.json` (gitignored; holds chat routing only).
- Answers from the Node agent: each message runs
  `node src/cli.js "<text>"` with `COINGECKO_BASE_URL` pointing at the
  keyed proxy — Telegram and CLI share parser/radar/brief/watches.
- `/start` welcome + command list; `/watch` normalized in the bot
  (bare mint → drain 30, bare symbol → price 10) and routed per chat;
  `/unwatch` removes the underlying watch only when no chat still
  wants that token; `/watchlist` is per-chat.
- Watch checks every 5 min via new `src/check-watches.js`
  (`checkWatchesDetailed()` returns [{key, alert}],
  key = `kind:mint|symbol`); alerts go to subscribing chats only.
- Plain-text replies chunked at 4000 chars; typing indicator while
  the Node agent works. `src/telegram.js` kept for self-hosting with
  a user's own token (`npm start`).

### Robustness fixes found while wiring the bot
- `getJson` had no fetch timeout: one hung upstream stalled a whole
  watch-check round past 120s. Added a hard `AbortSignal.timeout`
  (60s; cold category queries observed at 40-90s) + one retry on
  transient 5xx/network errors in the market client.
- `getNewPoolsDeep` fetched radar pages sequentially (~2m21s for
  /brief); pages now fetch in parallel (/radar ~62s uncached).
- Bot subprocess timeouts sized to upstream reality (CLI 240s,
  watch check 300s); a 4-watch check round measured 102s.

### Verification
- `npm run check` passes (Node --check all src + py_compile bot.py).
- Watch-command normalization unit-tested (mint/symbol/drain/liq
  cases mirror src/parser.js); per-chat watchlist rendering tested.
- Bot process up: log shows getMe + setMyCommands ok, polling with
  no errors. Live round-trip proven 2026-12-07 17:40 UTC: user sent
  /start, bot replied welcome (message_id 2). A 5-min watch check
  fired one drain alert for a CLI-created watch and correctly logged
  it without sending (no subscribed chat).
- Ops note: VM replacement kills bot + proxy (observed 17:59 UTC);
  restart both (proxy first), offset persistence prevents replays.

## 2026-12-08 (demo video + submission texts)

Demo recorded with asciinema (`demo-driver.sh`, keyed proxy path,
pre-warmed cache) and rendered with agg (`--speed 1.0
--idle-time-limit 12`) + ffmpeg (faststart, yuv420p):

- Flow: `/brief` → `/radar` → `/research <spotlight mint>` →
  `/watch <mint> drain 30` → `/price SOL`, all live data.
- Take 3 (final): spotlight SANTAHAT (score 7/9, liq $26.1K);
  research deepest pool $28.0K; drain baseline $27,976.06;
  movers live (no fetch failures in the take).
- `demo.mp4`: 103.7s (1m44s), 473KB. `demo.gif`: 516KB, embedded in
  README. `demo.cast` kept as the raw recording.
- Takes 1–2 discarded: take 1 too fast to read (51s); take 2 hit a
  flaky markets endpoint + a $1.3-liquidity spotlight.

Resilience fixes made during recording (committed with the demo):
- `cg()`: one retry on transient 5xx/network errors (never 429);
  fetch timeout 30s → 60s (cold keyed markets observed at 40–90s).
- `buildBrief()`: `Promise.allSettled` — a failed movers call now
  degrades to an honest "unavailable" line instead of failing the
  whole brief; radar failure still fails the brief.

`SUBMISSION.md` written: ready-to-paste Superteam Earn texts (name,
description, CoinGecko role, Solana usage, repo + raw MP4 links,
X @zvnsagara).

### Gaps remaining
- Superteam Earn submission itself (manual by user; deadline
  15 Dec 2026 23:59 UTC).
- CoinGecko markets endpoint was flaky on 8 Dec (timeouts/502s);
  retry + proxy cache absorb most of it.
- 20:14 UTC: bot + proxy restarted again after SIGTERM (VM
  replacement cadence ~2h). Watch-check rounds had been timing out
  at 300s during a slow-upstream window (19:43-20:11 UTC);
  checkWatchesDetailed now evaluates watches in parallel — a round
  completed in ~182s under the same conditions.
