// src/cli.js — interactive CLI + one-shot mode.
//   npm run cli                 interactive REPL
//   node src/cli.js "/price SOL"  one-shot: print answer and exit
// Works keyless (public endpoints); COINGECKO_API_KEY raises rate limits.

import readline from 'node:readline';
import { handleMessage, HELP_TEXT } from './agent.js';
import { addWatch, removeWatch, listWatches, startWatcher } from './watch.js';
import { config } from './coingecko.js';

const callbacks = {
  onWatch: (intent) => addWatch(intent),
  onUnwatch: (intent) => removeWatch(intent),
  onWatchlist: () => listWatches(),
};

const oneShot = process.argv.slice(2).join(' ').trim();
if (oneShot) {
  console.log(await handleMessage(oneShot, callbacks));
  process.exit(0);
}

console.log(`Zvn Solana Agent (CLI). Data: ${config.CG_BASE} + ${config.GT_BASE}${config.viaProxy ? ' (keyed via local proxy)' : config.hasKey ? ' (keyed)' : ' (keyless dev mode)'}`);
console.log('Type a question, /help for commands, "exit" to quit.');

startWatcher({
  intervalMs: 60_000,
  onAlert: (text) => console.log(`\n${text}\n> `),
});

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
console.log(HELP_TEXT);
rl.prompt();

rl.on('line', async (line) => {
  const text = line.trim();
  if (text.toLowerCase() === 'exit' || text.toLowerCase() === 'quit') {
    rl.close();
    return;
  }
  console.log(await handleMessage(text, callbacks));
  rl.prompt();
});

rl.on('close', () => {
  console.log('Bye.');
  process.exit(0);
});
