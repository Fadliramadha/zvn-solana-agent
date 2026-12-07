// src/telegram.js — Telegram bot (node-telegram-bot-api, polling).
// Run: npm start  (needs TELEGRAM_BOT_TOKEN in .env; COINGECKO_API_KEY optional)
// NOTE: the LIVE bot (@zvn_solana_agent_bot) runs via ../bot.py instead —
// its token lives in secure storage (Muse connector custom.telegram-bot),
// so no token ever enters this repo. This Node version remains for
// self-hosting with your own token.

import TelegramBot from 'node-telegram-bot-api';
import { handleMessage, HELP_TEXT } from './agent.js';
import { addWatch, removeWatch, listWatches, startWatcher } from './watch.js';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error('TELEGRAM_BOT_TOKEN is not set in .env. The bot cannot start. Try the CLI: npm run cli');
  process.exit(1);
}

const bot = new TelegramBot(token, { polling: true });
console.log('Zvn Solana Agent (Telegram) running. Send /help to start.');

// Alerts go to chats that have created a watch this session.
// (Hackathon-simple; production would persist chatId per watch.)
const alertChats = new Set();
startWatcher({
  intervalMs: 60_000,
  onAlert: (text) => {
    for (const chatId of alertChats) {
      bot.sendMessage(chatId, text).catch((e) => console.error('[telegram] alert failed:', e.message));
    }
  },
});

bot.onText(/\/start/, (msg) => {
  bot.sendMessage(msg.chat.id, HELP_TEXT);
});

bot.on('message', async (msg) => {
  if (!msg.text || msg.text.startsWith('/start')) return;
  const chatId = msg.chat.id;
  try {
    const answer = await handleMessage(msg.text, {
      onWatch: (intent) => {
        alertChats.add(chatId);
        return addWatch(intent);
      },
      onUnwatch: (intent) => removeWatch(intent),
      onWatchlist: () => listWatches(),
    });
    await bot.sendMessage(chatId, answer);
  } catch (err) {
    await bot.sendMessage(chatId, `Something went wrong: ${err.message}`);
  }
});

bot.on('polling_error', (err) => console.error('[telegram] polling error:', err.message));
