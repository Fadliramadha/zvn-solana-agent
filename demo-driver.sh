#!/bin/bash
# Demo driver: runs the Long Tail demo flow against live CoinGecko data
# (Analyst key injected by the local proxy on 127.0.0.1:8792).
# Flow: /brief -> /radar -> /research <spotlight mint> -> /watch drain -> /price SOL
cd ~/workspace/hackathons/longtail-solana-agent
export COINGECKO_BASE_URL=http://127.0.0.1:8792/api/v3

sleep 3
echo "Zvn Solana Agent — Solana long-tail monitor (live CoinGecko data)"
sleep 3

echo ""
echo "> /brief"
node src/cli.js "/brief" | tee /tmp/zvn-brief.txt
MINT=$(grep -oE 'research [1-9A-HJ-NP-Za-km-z]{32,44}' /tmp/zvn-brief.txt | head -1 | awk '{print $2}')
if [ -z "$MINT" ]; then
  MINT="DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"  # BONK fallback
fi
sleep 10

echo ""
echo "> /radar"
node src/cli.js "/radar"
sleep 10

echo ""
echo "> /research $MINT"
node src/cli.js "/research $MINT"
sleep 10

echo ""
echo "> /watch $MINT drain 30"
node src/cli.js "/watch $MINT drain 30"
sleep 10

echo ""
echo "> /price SOL"
node src/cli.js "/price SOL"
sleep 4
echo ""
echo "Demo done — repo: github.com/Fadliramadha/zvn-solana-agent"
sleep 3
