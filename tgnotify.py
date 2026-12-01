#!/usr/bin/env python3
"""Minimal Telegram notifier. Stdlib only; copy into any project.

Env:  TELEGRAM_BOT_TOKEN  (from @BotFather)
      TELEGRAM_CHAT_ID    (run `tgnotify.py chat-id` after messaging your bot)

Library:  from tgnotify import send; send("text", title="optional")
CLI:      echo "backup done" | tgnotify.py --title "Cubi"
          tgnotify.py chat-id
"""
import argparse
import json
import os
import sys
import urllib.request

LIMIT = 4096  # Telegram max message length


def _call(token, method, payload=None):
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/{method}",
        data=json.dumps(payload or {}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.load(r)


def send(text, title=None, token=None, chat_id=None, silent=False):
    """Send a message; long texts are split into several messages."""
    token = token or os.environ["TELEGRAM_BOT_TOKEN"]
    chat_id = chat_id or os.environ["TELEGRAM_CHAT_ID"]
    body = f"{title}\n{text}" if title else text
    chunks, cur = [], ""
    for line in body.splitlines(keepends=True):
        while len(line) > LIMIT:  # single overlong line
            chunks.append(line[:LIMIT])
            line = line[LIMIT:]
        if len(cur) + len(line) > LIMIT:
            chunks.append(cur)
            cur = ""
        cur += line
    if cur:
        chunks.append(cur)
    for c in chunks:
        _call(token, "sendMessage", {
            "chat_id": chat_id, "text": c,
            "disable_web_page_preview": True, "disable_notification": silent,
        })


def chat_ids(token=None):
    """Chats that recently messaged the bot: [(chat_id, name)]."""
    token = token or os.environ["TELEGRAM_BOT_TOKEN"]
    seen = {}
    for u in _call(token, "getUpdates").get("result", []):
        chat = (u.get("message") or u.get("channel_post") or {}).get("chat")
        if chat:
            seen[chat["id"]] = chat.get("title") or chat.get("username") or chat.get("first_name")
    return list(seen.items())


if __name__ == "__main__":
    p = argparse.ArgumentParser(description="Send stdin to Telegram, or `chat-id` to find your chat id.")
    p.add_argument("cmd", nargs="?", choices=["chat-id"])
    p.add_argument("--title")
    p.add_argument("--silent", action="store_true")
    a = p.parse_args()
    if a.cmd == "chat-id":
        found = chat_ids()
        if not found:
            sys.exit("No messages yet: send your bot any message in Telegram, then run again.")
        for cid, name in found:
            print(cid, name)
    else:
        send(sys.stdin.read().strip() or "(empty)", title=a.title, silent=a.silent)
