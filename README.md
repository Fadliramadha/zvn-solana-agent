# Zvn Solana Agent

An AI agent that monitors Solana long-tail tokens with live CoinGecko market
data and onchain DEX data — ask in plain language, get prices, movers,
trending/new pools, token research (liquidity, volume, pool age), and
price/liquidity move alerts. Runs as a CLI or a Telegram bot.

**Built for the Long Tail hackathon (Superteam × CoinGecko), AI Agents track.**
Development started 7 December 2026, inside the hackathon build window
(1–15 Dec 2026). Submission deadline: 15 Dec 2026, 23:59 UTC.

## Status

Scaffold + data layer (7 Dec 2026). The core commands below are implemented
and verified against live public endpoints. Not yet built: persistent
per-chat Telegram alert routing, scheduled research briefs, demo video.

## Role of the CoinGecko API

CoinGecko is the agent's only market-data source:

- **Market data** — `simple/price`, `simple/token_price/solana` (price by
  mint address), `coins/markets` with the `solana-ecosystem` category
  (movers universe), `search` (symbol → coin id resolution).
- **Onchain data** — trending pools, new pools, and per-token pool research
  (deepest-pool liquidity, 24h volume, pool age) via the GeckoTerminal API,
  with a keyed upgrade path to CoinGecko's onchain endpoints
  (`USE_CG_ONCHAIN=1` + `COINGECKO_API_KEY`, sent as `x-cg-pro-api-key`).

Keyless public endpoints are used for local development; the Analyst-plan
key from the hackathon access form raises rate limits and unlocks the
keyed onchain endpoints.

## How it uses Solana

Everything is Solana-scoped: prices resolve through Solana mint addresses,
movers cover the Solana ecosystem, and onchain research reads Solana DEX
pools (Orca, Raydium, PumpSwap, Meteora, …) — liquidity depth and pool age
are the agent's core long-tail risk signals.

## Architecture

Three-layer intent parsing (ported from the author's Zvn Market Agent):

1. **Regex commands** — `/price`, `/research`, `/movers`, `/trending`,
   `/newpools`, `/watch`, plus natural phrasing and bare mint addresses
   (base58, 32–44 chars).
2. **LLM intent** (optional, OpenAI-compatible) — only consulted when the
   regex layer cannot parse the message.
3. **Regex fallback** — the agent works fully without an LLM key.

Watch alerts fire when a token's price **or** its deepest-pool liquidity
moves past a user-set threshold; the reference value resets after each alert.

## Run it

```bash
npm install
cp .env.example .env   # optional: add COINGECKO_API_KEY / TELEGRAM_BOT_TOKEN
npm run cli            # interactive CLI
node src/cli.js "/price SOL"        # one-shot mode
node src/cli.js "/research <mint>"  # onchain research by mint
npm start              # Telegram bot (needs TELEGRAM_BOT_TOKEN)
```

## Commands

| Command | What it does |
|---|---|
| `/price <symbol\|mint>` | Price, 24h %, market cap, volume |
| `/research <symbol\|mint>` | + deepest-pool liquidity, pool age, FDV |
| `/movers` | Solana-ecosystem gainers & losers (24h) |
| `/trending` | Trending Solana pools |
| `/newpools` | Newest Solana pool launches |
| `/watch <token> <pct> [price\|liquidity]` | Alert on a ≥pct move |
| `/watchlist`, `/unwatch <token>` | Manage watches |

## License

MIT
