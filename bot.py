#!/usr/bin/env python3
"""Zvn Solana Agent — live Telegram bot (@zvn_solana_agent_bot).

Architecture (hackathon-simple, token never touches this repo):
- This thin Python process long-polls the Telegram Bot API through the
  Muse connector helper (custom.telegram-bot): the bot token stays in
  secure storage and is injected by the harness, never in code/env/logs.
- Answers come from the project's own Node agent: each message runs
  `node src/cli.js "<text>"` (keyed CoinGecko data via the local proxy),
  so Telegram and CLI share one brain (parser, radar, brief, watches).
- Watch alerts: every 5 minutes the bot runs `node src/check-watches.js`,
  which returns structured alerts [{key, alert}]; the bot routes each
  alert to the chat(s) that registered that watch (persisted mapping).

State: data/bot-state.json (update offset + chat<->watch routing).
Run:  python3 bot.py        (log: bot.log when run via setsid)
Env:  COINGECKO_BASE_URL (default http://127.0.0.1:8792/api/v3),
      TG_HELPER_DIR (default ~/workspace/custom-connectors/custom.telegram-bot/bin)
"""
import json
import os
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

PROJECT = Path(__file__).resolve().parent
STATE_FILE = PROJECT / "data" / "bot-state.json"
TG_HELPER_DIR = os.environ.get(
    "TG_HELPER_DIR",
    str(Path.home() / "workspace/custom-connectors/custom.telegram-bot/bin"),
)
sys.path.insert(0, TG_HELPER_DIR)
from tg import call as tg_call  # noqa: E402  (connector helper; token injected)

NODE_ENV = {
    **os.environ,
    "COINGECKO_BASE_URL": os.environ.get(
        "COINGECKO_BASE_URL", "http://127.0.0.1:8792/api/v3"
    ),
}
WATCH_CHECK_EVERY = 300  # seconds
MINT_RE = re.compile(r"^[1-9A-HJ-NP-Za-km-z]{32,44}$")

WELCOME = """Zvn Solana Agent — I monitor Solana long-tail tokens with live CoinGecko market + onchain DEX data.

Commands:
/brief — long-tail brief: radar passers, movers, spotlight token
/radar — new-pool radar (<6h) with a transparent 0-9 risk score
/price <symbol|mint> — price, 24h %, market cap, volume
/research <symbol|mint> — + deepest-pool liquidity, pool age, FDV
/movers — Solana ecosystem gainers & losers (24h)
/trending — trending Solana pools
/newpools — newest Solana pool launches
/watch <mint> drain [pct] — alert if deepest-pool liquidity drops (rug signal)
/watch <symbol|mint> <pct> — alert on a price move
/watchlist — your watches
/unwatch <symbol|mint> — stop watching
/help — full help

Natural language works too: "SOL price?", "radar", "trending pools", or paste a mint address."""

COMMANDS = [
    {"command": "start", "description": "Welcome + command list"},
    {"command": "brief", "description": "Long-tail brief: radar, movers, spotlight"},
    {"command": "radar", "description": "New-pool radar with 0-9 risk score"},
    {"command": "price", "description": "Price, 24h %, market cap, volume"},
    {"command": "research", "description": "Token research incl. pool liquidity"},
    {"command": "movers", "description": "Solana ecosystem gainers & losers"},
    {"command": "trending", "description": "Trending Solana pools"},
    {"command": "newpools", "description": "Newest Solana pool launches"},
    {"command": "watch", "description": "Watch a token: /watch <mint> drain"},
    {"command": "watchlist", "description": "Your active watches"},
    {"command": "unwatch", "description": "Stop watching a token"},
    {"command": "help", "description": "Full help"},
]


def log(msg):
    print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg}", flush=True)


def load_state():
    try:
        return json.loads(STATE_FILE.read_text())
    except Exception:
        return {"offset": 0, "watch_chats": {}, "chat_watches": {}}


def save_state(state):
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(state, indent=2))


def run_cli(text, timeout=240):
    """Ask the Node agent one question; return its answer text."""
    try:
        r = subprocess.run(
            ["node", "src/cli.js", text],
            cwd=PROJECT, env=NODE_ENV, capture_output=True, text=True,
            timeout=timeout,
        )
        out = (r.stdout or "").strip()
        if r.returncode != 0:
            log(f"cli rc={r.returncode} err={(r.stderr or '')[:200]}")
            return out or "The agent hit an error. Try again in a moment."
        return out or "(empty answer)"
    except subprocess.TimeoutExpired:
        return "That took too long (data APIs are slow right now). Try again."


def send(chat_id, text):
    """Send plain text, chunked under Telegram's 4096-char limit."""
    last = None
    for i in range(0, max(len(text), 1), 4000):
        chunk = text[i:i + 4000]
        res = tg_call("sendMessage", {"chat_id": chat_id, "text": chunk})
        if res.get("ok"):
            last = res["result"]["message_id"]
        else:
            log(f"sendMessage failed chat={chat_id}: {res}")
            return None
    return last


def typing(chat_id):
    try:
        tg_call("sendChatAction", {"chat_id": chat_id, "action": "typing"})
    except Exception:
        pass


def watch_key(token, kind):
    return f"{kind}:{token}"


def parse_watch_args(args):
    """Mirror src/parser.js watch rules. Returns (token, kind, threshold, cli_text)."""
    if not args:
        return None
    token = args[0]
    rest = [a.lower() for a in args[1:]]
    is_mint = bool(MINT_RE.match(token))
    token_norm = token if is_mint else token.upper()
    if "drain" in rest:
        nums = [a for a in rest if re.fullmatch(r"\d+(\.\d+)?", a)]
        threshold = float(nums[0]) if nums else 30
        return token_norm, "liquidity", threshold, f"/watch {token} drain {threshold:g}"
    nums = [a for a in rest if re.fullmatch(r"\d+(\.\d+)?", a)]
    if nums:
        threshold = float(nums[0])
        kind = "liquidity" if any("liq" in a for a in rest) else "price"
        suffix = " liquidity" if kind == "liquidity" else ""
        return token_norm, kind, threshold, f"/watch {token} {threshold:g}{suffix}"
    # Bare /watch <token>: mint -> drain guard (the long-tail default),
    # symbol -> 10% price move.
    if is_mint:
        return token_norm, "liquidity", 30, f"/watch {token} drain 30"
    return token_norm, "price", 10, f"/watch {token} 10"


def handle_watch(state, chat_id, args):
    parsed = parse_watch_args(args)
    if not parsed:
        return "Usage: /watch <mint> drain [pct]  or  /watch <symbol|mint> <pct>"
    token, kind, threshold, cli_text = parsed
    answer = run_cli(cli_text)
    if "active" in answer or "updated" in answer:
        key = watch_key(token, kind)
        chats = state["watch_chats"].setdefault(key, [])
        if chat_id not in chats:
            chats.append(chat_id)
        state["chat_watches"].setdefault(str(chat_id), {})[key] = {
            "token": token, "kind": kind, "threshold": threshold,
        }
        save_state(state)
        answer += "\nAlerts will be sent to this chat."
    return answer


def handle_unwatch(state, chat_id, args):
    if not args:
        return "Usage: /unwatch <symbol|mint>"
    token = args[0] if MINT_RE.match(args[0]) else args[0].upper()
    mine = state["chat_watches"].get(str(chat_id), {})
    removed = []
    for key in list(mine):
        if mine[key]["token"] == token:
            removed.append(key)
            del mine[key]
            chats = state["watch_chats"].get(key, [])
            if chat_id in chats:
                chats.remove(chat_id)
    if not removed:
        return f"You have no watch on {token} in this chat."
    # Remove the underlying watch only when no chat anywhere still wants
    # this token (any kind) — watch.js removes by token, all kinds.
    still_wanted = any(
        w["token"] == token
        for cw in state["chat_watches"].values() for w in cw.values()
    )
    if not still_wanted:
        run_cli(f"/unwatch {args[0]}")
        for key in removed:
            state["watch_chats"].pop(key, None)
    save_state(state)
    return f"Watch removed for {token} in this chat."


def handle_watchlist(state, chat_id):
    mine = state["chat_watches"].get(str(chat_id), {})
    if not mine:
        return "No active watches in this chat. Add one: /watch <mint> drain"
    lines = ["Your watches:"]
    for w in mine.values():
        tok = w["token"]
        label = f"{tok[:6]}…{tok[-4:]}" if MINT_RE.match(tok) else tok
        kind = "liquidity drain" if w["kind"] == "liquidity" else "price move"
        lines.append(f"- {label} {kind} ≥{w['threshold']:g}%")
    return "\n".join(lines)


def handle_message(state, msg):
    chat_id = msg["chat"]["id"]
    text = (msg.get("text") or "").strip()
    if not text:
        return
    # Strip @botname suffix Telegram appends in groups: /brief@zvn_solana_agent_bot
    text = re.sub(r"^(/\w+)@\w+", r"\1", text)
    cmd = text.split()[0].lower() if text.startswith("/") else ""
    args = text.split()[1:] if cmd else []
    log(f"msg chat={chat_id} cmd={cmd or '(nl)'} text={text[:80]!r}")

    if cmd == "/start":
        mid = send(chat_id, WELCOME)
        log(f"replied /start chat={chat_id} message_id={mid}")
        return
    typing(chat_id)
    if cmd == "/watch":
        answer = handle_watch(state, chat_id, args)
    elif cmd == "/unwatch":
        answer = handle_unwatch(state, chat_id, args)
    elif cmd == "/watchlist":
        answer = handle_watchlist(state, chat_id)
    else:
        answer = run_cli(text)
    mid = send(chat_id, answer)
    log(f"replied chat={chat_id} cmd={cmd or '(nl)'} message_id={mid} chars={len(answer)}")


def check_watches(state):
    try:
        r = subprocess.run(
            ["node", "src/check-watches.js"],
            cwd=PROJECT, env=NODE_ENV, capture_output=True, text=True, timeout=600,
        )
        alerts = json.loads(r.stdout.strip() or "[]")
    except Exception as e:
        log(f"watch check failed: {e}")
        return
    if alerts:
        log(f"watch check: {len(alerts)} alert(s)")
    for a in alerts:
        chats = state["watch_chats"].get(a["key"], [])
        if not chats:
            log(f"alert {a['key']} has no subscribed chat (CLI-created watch); logged only")
            continue
        for chat_id in chats:
            mid = send(chat_id, a["alert"])
            log(f"alert sent key={a['key']} chat={chat_id} message_id={mid}")


def main():
    state = load_state()
    me = tg_call("getMe")
    if not me.get("ok"):
        log(f"getMe failed: {me}")
        return 1
    log(f"bot up: @{me['result']['username']} (id {me['result']['id']}), offset={state['offset']}")
    res = tg_call("setMyCommands", {"commands": COMMANDS})
    log(f"setMyCommands ok={res.get('ok')}")
    last_check = time.time()
    check_lock = threading.Lock()

    def check_in_background():
        # Watch checks can take minutes on slow-upstream days; run them
        # off the polling loop so messages are never stuck behind a check.
        if not check_lock.acquire(blocking=False):
            log("watch check skipped: previous round still running")
            return
        try:
            check_watches(state)
        finally:
            check_lock.release()

    while True:
        try:
            res = tg_call("getUpdates", {
                "offset": state["offset"], "timeout": 25,
                "allowed_updates": ["message"],
            })
        except Exception as e:
            log(f"getUpdates exception: {e}")
            time.sleep(5)
            continue
        if not res.get("ok"):
            log(f"getUpdates not ok: {res}")
            time.sleep(5)
        else:
            for upd in res.get("result", []):
                state["offset"] = upd["update_id"] + 1
                save_state(state)
                msg = upd.get("message")
                if msg:
                    try:
                        handle_message(state, msg)
                    except Exception as e:
                        log(f"handle_message error: {e}")
                        try:
                            send(msg["chat"]["id"], "Something went wrong handling that. Try /help.")
                        except Exception:
                            pass
        if time.time() - last_check >= WATCH_CHECK_EVERY:
            last_check = time.time()
            threading.Thread(target=check_in_background, daemon=True).start()


if __name__ == "__main__":
    sys.exit(main())
