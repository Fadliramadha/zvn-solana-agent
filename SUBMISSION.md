# Superteam Earn submission — Long Tail: AI Agents with Coingecko Data

Ready-to-paste texts for the Superteam Earn submission form
(https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data).
Deadline: 15 Dec 2026, 23:59 UTC. Submit is manual by the user.

## Project name

Zvn Solana Agent

## Short description (one line)

An AI agent that monitors Solana long-tail tokens with live CoinGecko market + onchain DEX data: a new-pool risk radar, liquidity-drain (rug) alerts, and a daily long-tail brief — via CLI and Telegram.

## Project description

Most crypto agents answer "what's the price of SOL?" Zvn Solana Agent is built for the long tail: the thousands of Solana tokens outside the top 100, where the risks that actually hurt people are thin liquidity, brand-new pools, and liquidity drains that precede a rug.

It has three long-tail-specific tools:

- **/radar** — scans Solana pools younger than 6 hours and scores each one's initial risk 0–9 from five printed, auditable components (liquidity depth, 1h volume/liquidity, 1h trade count, survived the first hour, price-data presence). Pools under a $5K liquidity floor are flagged thin and excluded: a pool you cannot exit is not a candidate.
- **/watch <mint> drain** — a liquidity-drain alert that fires only when a token's deepest-pool liquidity drops ≥30% from its baseline. A drain is the earliest rug signal, and it is tracked separately from price-move alerts (a token can hold its price while its pool is being emptied).
- **/brief** — one message that summarizes the long tail right now: radar passers, 24h movers, and a spotlight token with data-backed reasons.

Around those: plain-language and slash-command access to prices (by symbol or mint address), token research (deepest-pool liquidity, pool age, FDV), Solana-ecosystem movers, trending and newest pools, and price-move watches. Intent parsing is three-layer (regex commands → optional LLM → regex fallback), so the agent works fully without an LLM key.

Development started 7 December 2026, inside the hackathon build window. The architecture is ported from the author's earlier Zvn Market Agent; the Solana data layer, radar scoring, drain watches, and brief were built new for Long Tail.

## Role of the CoinGecko API

CoinGecko is the agent's only data source, for both market and onchain data, on the complimentary Analyst plan:

- **Market** — `simple/price` and `simple/token_price/solana` (price by mint address), `coins/markets` with the `solana-ecosystem` category (the movers universe), `search` (symbol → coin id resolution).
- **Onchain** — CoinGecko's onchain endpoints (`/api/v3/onchain/networks/solana/...`): trending pools, new pools (the radar's input, paged 3×20), and per-token pool data (research + drain baselines).

The Analyst key is injected by a local proxy, so the key never enters the repository or the agent's environment. If the proxy is down, the agent falls back automatically to CoinGecko's public keyless host and the public GeckoTerminal API.

## How it uses Solana

Everything is Solana-scoped. Tokens are addressed by Solana mint, movers cover the Solana ecosystem, and the radar, research, and drain tools read Solana DEX pools (Orca, Raydium, PumpSwap, Meteora, Pump.fun, …). The core risk signals — liquidity depth, pool age, volume/liquidity ratio, trade count, and liquidity drains — are computed from Solana pool data.

## Links

- Repository: https://github.com/Fadliramadha/zvn-solana-agent
- Demo video (≤3 min): https://raw.githubusercontent.com/Fadliramadha/zvn-solana-agent/master/demo.mp4
- X: @zvnsagara

## Status (honest)

The CLI is live and verified against the keyed Analyst path (radar, drain watch with a live baseline, brief, research, movers — all shown in the demo with real data). The Telegram bot (@zvn_solana_agent_bot) is live with long-polling and per-chat alert routing. Demo video recorded 8 Dec 2026.
