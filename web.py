#!/usr/bin/env python3
"""Small read-only web page over Tinker Forever's AH scan history (history.db).

  GET /                 the page (static/index.html)
  GET /api/current      latest scan per house with its opportunities
  GET /api/trends       price + profit series: ?house=ID&days=N

Stdlib only. Env: TINKER_DATA (where history.db lives), PORT (default 8095).
"""
import json
import os
import sqlite3
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = Path(os.environ.get("TINKER_DATA", HERE))
DB_PATH = DATA / "history.db"
INDEX = HERE / "static" / "index.html"


def connect():
    if not DB_PATH.exists():
        return None
    db = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    return db


def current(db):
    houses = []
    latest = db.execute(
        "SELECT s.* FROM scans s JOIN (SELECT house, MAX(ts) ts FROM scans GROUP BY house) l "
        "ON s.house = l.house AND s.ts = l.ts ORDER BY s.house").fetchall()
    week_ago = time.time() - 7 * 86400
    for s in latest:
        opps = []
        for o in db.execute("SELECT * FROM opps WHERE scan_id = ? ORDER BY profit DESC", (s["id"],)):
            # how long has this one been around, and how often did it show up recently?
            seen = db.execute(
                "SELECT MIN(sc.ts) first, COUNT(*) n FROM opps o JOIN scans sc ON sc.id = o.scan_id "
                "WHERE sc.house = ? AND o.kind = ? AND o.item_id = ? AND sc.ts >= ?",
                (s["house"], o["kind"], o["item_id"], week_ago)).fetchone()
            opps.append({**dict(o), "first_seen": seen["first"], "seen_scans_7d": seen["n"]})
        n_scans = db.execute("SELECT COUNT(*) FROM scans WHERE house = ? AND ts >= ?",
                             (s["house"], week_ago)).fetchone()[0]
        houses.append({"house": s["house"], "ts": s["ts"], "n_items": s["n_items"],
                       "scans_7d": n_scans, "opps": opps})
    return {"now": time.time(), "houses": houses}


def trends(db, house, days):
    since = time.time() - days * 86400
    prices = {}
    for r in db.execute(
            "SELECT s.ts, p.item_id, p.name, p.min_price, p.quantity, p.vendor, p.breakeven "
            "FROM prices p "
            "JOIN scans s ON s.id = p.scan_id WHERE s.house = ? AND s.ts >= ? ORDER BY s.ts",
            (house, since)):
        e = prices.setdefault(r["item_id"], {"item_id": r["item_id"], "name": r["name"],
                                             "vendor": r["vendor"], "points": []})
        e["name"] = r["name"] or e["name"]
        e["vendor"] = r["vendor"] or e["vendor"]
        e["points"].append([r["ts"], r["min_price"], r["quantity"], r["breakeven"]])
    profit = [list(r) for r in db.execute(
        "SELECT s.ts, COALESCE(MAX(o.profit), 0), COUNT(o.scan_id) FROM scans s "
        "LEFT JOIN opps o ON o.scan_id = s.id WHERE s.house = ? AND s.ts >= ? "
        "GROUP BY s.id ORDER BY s.ts", (house, since))]
    # profit: [ts, best single opportunity, number of opportunities] per scan. Not summed:
    # a craft flip and a direct flip often compete for the same listings.
    return {"house": house, "days": days, "profit": profit,
            "prices": sorted(prices.values(), key=lambda e: e["name"] or "")}


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, code=200):
        self._send(code, json.dumps(obj).encode(), "application/json")

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(url.query)
        if url.path == "/":
            return self._send(200, INDEX.read_bytes(), "text/html; charset=utf-8")
        if not url.path.startswith("/api/"):
            return self._json({"error": "not found"}, 404)
        db = connect()
        if db is None:
            return self._json({"error": "no scans yet", "houses": []}, 200)
        try:
            if url.path == "/api/current":
                return self._json(current(db))
            if url.path == "/api/trends":
                try:
                    house = int(q["house"][0])
                    days = max(1, min(90, int(q.get("days", ["7"])[0])))
                except (KeyError, ValueError):
                    return self._json({"error": "house=<id> required"}, 400)
                return self._json(trends(db, house, days))
            return self._json({"error": "not found"}, 404)
        finally:
            db.close()

    def log_message(self, fmt, *args):  # quiet: only errors
        pass


def main():
    port = int(os.environ.get("PORT", "8095"))
    print(f"tinker-forever web on :{port}, reading {DB_PATH}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
