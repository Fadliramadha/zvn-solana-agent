// src/check-watches.js — one watch-check round, JSON on stdout.
// Used by bot.py (Telegram): prints [{ key, alert }] so the bot can route
// each alert to the chat(s) that registered that watch.
//   node src/check-watches.js
import { checkWatchesDetailed } from './watch.js';

const alerts = await checkWatchesDetailed();
console.log(JSON.stringify(alerts));
