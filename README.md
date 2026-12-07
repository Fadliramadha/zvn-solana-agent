# Zvn Solana Agent

An AI agent that monitors Solana **long-tail** tokens with live CoinGecko
market + onchain DEX data. Ask in plain language; get prices, movers,
token research — and three long-tail-specific tools a generic price bot
doesn't have:

- **`/radar`** — new-pool radar: scans Solana pools younger than 6 hours
  and scores each one's initial risk 0–9 from five printed components
  (liquidity depth, 1h volume/liquidity, 1h trade count, survived first
  hour, price-data presence). Pools under a $5K liquidity floor are
  flagged thin and excluded — a pool you cannot exit is not a candidate.
- **`/watch <mint> drain`** — liquidity-drain alert: fires only when a
  token's deepest-pool liquidity drops ≥30% from its baseline (the
  earliest rug signal), separate from price-move alerts.
- **`/brief`** — one-message long-tail brief: radar passers, 24h movers,
  and a spotlight token with data-backed reasons.

Runs as a CLI or a Telegram bot.

**Built for the Long Tail hackathon (Superteam × CoinGecko), AI Agents
track.** Development started 7 December 2026, inside the hackathon build
window (1–15 Dec 2026). Submission deadline: 15 Dec 2026, 23:59 UTC.

## Role of the CoinGecko API

CoinGecko is the agent's only data source, market and onchain:

- **Market** — `simple/price`, `simple/token_price/solana` (price by mint
  address), `coins/markets` (`solana-ecosystem` category = movers
  universe), `search` (symbol → coin id).
- **Onchain** — CoinGecko's keyed onchain endpoints
  (`/api/v3/onchain/networks/solana/...`: trending pools, new pools,
  per-token pools) power the radar, research, and drain watches.

### Keyed setup (Analyst plan)

The Analyst key is injected by a local proxy so the key never enters
this repo or the agent's environment:

```bash
# 1. Start the key-injecting proxy (connector helper, reads the key
#    from secure storage):
python3 <connector>/bin/cg.py serve --port 8792

# 2. Point the agent at it:
COINGECKO_BASE_URL=http://127.0.0.1:8792/api/v3 node src/cli.js "/radar"
```

Market and onchain calls both flow through the proxy with
`x-cg-pro-api-key` applied. If the proxy is down, the agent falls back
automatically: market data from the public keyless host, onchain data
from the public GeckoTerminal API. A direct key also works
(`COINGECKO_API_KEY`, pro host) — see `.env.example`.

## How it uses Solana

Everything is Solana-scoped: prices resolve through Solana mint
addresses, movers cover the Solana ecosystem, and the radar/research/
drain tools read Solana DEX pools (Orca, Raydium, PumpSwap, Meteora,
…). Liquidity depth, pool age, and drain detection are the agent's core
long-tail risk signals — the things that matter for tokens outside the
top 100.

## Architecture

Three-layer intent parsing (ported from the author's Zvn Market Agent):

1. **Regex commands** — `/price`, `/research`, `/radar`, `/brief`,
   `/movers`, `/trending`, `/newpools`, `/watch`, plus natural phrasing
   and bare mint addresses (base58, 32–44 chars).
2. **LLM intent** (optional, OpenAI-compatible) — only consulted when
   the regex layer cannot parse the message.
3. **Regex fallback** — the agent works fully without an LLM key.

## Live output (keyed path, 8 Dec 2026)

```text
$ node src/cli.js "/radar"
New-pool radar — Solana pools <6h old (scanned 60, fresh 60, pass 3, thin-liquidity 57)
Score = liquidity(3) + vol/liq 1h(2) + txns 1h(2) + survived 1h(1) + price data(1). Floor: liq ≥ $5K.

1. HYO / SOL [meteora-damm-v2] — score 7/9 (lower initial risk)
   liq $26.1K | vol1h $54.5K | 1h +16.76% | age 1m
   liquidity 2/3 ($26,060) · vol/liq 1h 2/2 (2.09) · txns 1h 2/2 (437) · age 0/1 (1m) · price data 1/1 (yes)
2. MINT / SOL [pumpswap] — score 7/9 (lower initial risk)
   liq $23.4K | vol1h $12.9K | 1h +5.09% | age 1m
   liquidity 2/3 ($23,406) · vol/liq 1h 2/2 (0.55) · txns 1h 2/2 (101) · age 0/1 (1m) · price data 1/1 (yes)

Flagged thin (<$5K liq, excluded): SI / SOL ($1.3K), ElonBTC / SOL ($2.0K), Hyo / PUMP ($2.7K) +54 more
```

```text
$ node src/cli.js "/watch DezXAZ…B263 drain"
Drain watch active: DezXAZ…B263 — alert if deepest-pool liquidity drops ≥30% (baseline $189,507.22).
```

## Run it

```bash
npm install
cp .env.example .env   # proxy base URL is pre-filled; key stays in secure storage
npm run cli            # interactive CLI
node src/cli.js "/radar"     # new-pool radar
node src/cli.js "/brief"     # long-tail brief
npm start              # Telegram bot (needs TELEGRAM_BOT_TOKEN)
```

## Commands

| Command | What it does |
|---|---|
| `/price <symbol\|mint>` | Price, 24h %, market cap, volume |
| `/research <symbol\|mint>` | + deepest-pool liquidity, pool age, FDV |
| `/radar` | New pools (<6h) with transparent 0–9 risk score, $5K floor |
| `/brief` | Radar passers + movers + spotlight token |
| `/movers` | Solana-ecosystem gainers & losers (24h) |
| `/trending` | Trending Solana pools |
| `/newpools` | Newest Solana pool launches |
| `/watch <token> <pct>` | Alert on a ≥pct price move |
| `/watch <mint> drain [pct]` | Alert on ≥pct liquidity drain (default 30) |
| `/watchlist`, `/unwatch <token>` | Manage watches |

## Status

Core + differentiators implemented and verified live on the keyed path
(8 Dec 2026): keyed market/onchain via proxy, radar scoring, drain
watch (live baseline + simulated drain firing), brief. Remaining:
Telegram live test with a bot token, demo video (≤3 min), Superteam
Earn submission.

## License

MIT
