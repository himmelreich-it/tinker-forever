#!/usr/bin/env python3
"""Tinker Forever AH watcher: scan WoW: Forever auction houses for vendor flips.

Two kinds of opportunity:
  * direct flip: an item listed on the AH below its vendor sell price
  * craft flip:  a recipe whose AH-bought reagents cost less than the vendor
                 sell price of what it makes (e.g. Silk Cloth -> Silk Bandage)

Stdlib only (Python 3.11+). Credentials via env: BNET_CLIENT_ID, BNET_CLIENT_SECRET.
Config, item cache, alert state and scan history live in $TINKER_DATA
(default: next to this script).
"""
import argparse
import base64
import json
import os
import sqlite3
import sys
import time
import tomllib
import traceback
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = Path(os.environ.get("TINKER_DATA", HERE))


# ---------------------------------------------------------------- API client

class Api:
    def __init__(self, region, client_id, client_secret, locale="en_GB"):
        self.region = region
        self.locale = locale
        self.base = f"https://{region}.api.blizzard.com"
        self._id, self._secret = client_id, client_secret
        self._token, self._token_exp = None, 0.0

    def _get_token(self):
        if self._token and time.time() < self._token_exp - 60:
            return self._token
        req = urllib.request.Request(
            "https://oauth.battle.net/token",
            data=urllib.parse.urlencode({"grant_type": "client_credentials"}).encode(),
        )
        auth = base64.b64encode(f"{self._id}:{self._secret}".encode()).decode()
        req.add_header("Authorization", f"Basic {auth}")
        with urllib.request.urlopen(req, timeout=30) as r:
            j = json.load(r)
        self._token = j["access_token"]
        self._token_exp = time.time() + j.get("expires_in", 3600)
        return self._token

    def get(self, path, namespace):
        """namespace: 'static' | 'dynamic' | 'profile'. Returns dict or None on 404."""
        qs = urllib.parse.urlencode(
            {"namespace": f"{namespace}-forever-{self.region}", "locale": self.locale})
        url = f"{self.base}{path}?{qs}"
        for attempt in range(5):
            req = urllib.request.Request(url)
            req.add_header("Authorization", f"Bearer {self._get_token()}")
            try:
                with urllib.request.urlopen(req, timeout=120) as r:
                    return json.load(r)
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    return None
                if e.code in (429, 500, 502, 503, 504) and attempt < 4:
                    time.sleep(2 ** attempt)
                    continue
                raise
        return None


# ---------------------------------------------------------------- item cache

class ItemCache:
    """Item name + vendor sell price, cached on disk (static data rarely changes)."""

    def __init__(self, api, path, max_new):
        self.api, self.path, self.max_new = api, path, max_new
        self.fetched = 0
        self.data = json.loads(path.read_text()) if path.exists() else {}

    def get(self, item_id, force=False):
        key = str(item_id)
        if key in self.data:
            return self.data[key]
        if not force and self.fetched >= self.max_new:
            return None  # budget for this run spent; picked up next run
        j = self.api.get(f"/data/wow/item/{item_id}", "static")
        self.fetched += 1
        time.sleep(0.02)  # stay well under 100 req/s
        rec = {
            "name": (j or {}).get("name"),
            "sell_price": (j or {}).get("sell_price", 0) or 0,
            "purchase_price": (j or {}).get("purchase_price", 0) or 0,
        }
        self.data[key] = rec
        return rec

    def save(self):
        self.path.write_text(json.dumps(self.data))


# ---------------------------------------------------------------- AH data

def load_book(api, ruleset, house_id):
    """item_id -> sorted [(unit_price_copper, quantity)] from auctions + commodities."""
    book = defaultdict(list)
    base = f"/data/wow/ruleset/{ruleset}/auctions/{house_id}"
    for payload in (api.get(base, "dynamic"), api.get(f"{base}/commodities", "dynamic")):
        for a in (payload or {}).get("auctions", []):
            item_id = a.get("item", {}).get("id")
            qty = a.get("quantity", 1) or 1
            if not item_id:
                continue
            if a.get("unit_price"):
                unit = a["unit_price"]
            elif a.get("buyout"):
                unit = a["buyout"] / qty  # buyout is the stack total
            else:
                continue  # bid-only
            book[item_id].append((unit, qty))
    for listings in book.values():
        listings.sort()
    return book


# ---------------------------------------------------------------- history (for the web page)

SCHEMA = """
CREATE TABLE IF NOT EXISTS scans (
    id INTEGER PRIMARY KEY, ts REAL NOT NULL, house INTEGER NOT NULL, n_items INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS opps (
    scan_id INTEGER NOT NULL REFERENCES scans(id), kind TEXT, item_id INTEGER, name TEXT,
    units INTEGER, profit REAL, spend REAL, detail TEXT);
CREATE TABLE IF NOT EXISTS prices (
    scan_id INTEGER NOT NULL REFERENCES scans(id), item_id INTEGER, name TEXT,
    min_price REAL, quantity INTEGER, vendor INTEGER, breakeven REAL);
CREATE INDEX IF NOT EXISTS opps_scan ON opps(scan_id);
CREATE INDEX IF NOT EXISTS prices_scan ON prices(scan_id);
CREATE INDEX IF NOT EXISTS scans_house_ts ON scans(house, ts);
"""


def open_db(path=None):
    db = sqlite3.connect(path or DATA / "history.db")
    db.executescript(SCHEMA)
    return db


def watched_items(recipes, opps):
    """Items whose price we track over time: recipe reagents/outputs + anything flippable."""
    ids = {o["item_id"] for o in opps}
    for r in recipes:
        ids.add(r["output"])
        ids.update(int(k) for k in r["reagents"])
    return ids


def craft_breakeven(book, items, recipes):
    """item_id -> highest unit price worth paying for it as a reagent (best recipe).

    Other reagents of the same recipe are priced at their current cheapest listing."""
    best = {}
    for r in recipes:
        product = items.get(r["output"]) or {}
        if not product.get("sell_price"):
            continue
        revenue = product["sell_price"] * r.get("yield", 1) - r.get("vendor_cost", 0)
        reagents = {int(k): v for k, v in r["reagents"].items()}
        for item_id, need in reagents.items():
            others = 0
            for other, n in reagents.items():
                if other == item_id:
                    continue
                if not book.get(other):
                    others = None
                    break
                others += book[other][0][0] * n
            if others is not None:
                be = (revenue - others) / need
                best[item_id] = max(best.get(item_id, be), be)
    return best


def record_scan(db, house_id, book, items, recipes, opps, ts=None):
    cur = db.execute("INSERT INTO scans (ts, house, n_items) VALUES (?, ?, ?)",
                     (ts or time.time(), house_id, len(book)))
    scan_id = cur.lastrowid
    db.executemany(
        "INSERT INTO opps VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [(scan_id, o["kind"], o["item_id"], o["name"], o["units"], o["profit"], o["spend"],
          o["detail"]) for o in opps])
    rows = []
    breakeven = craft_breakeven(book, items, recipes)
    for item_id in watched_items(recipes, opps):
        info = items.get(item_id) or {}
        listings = book.get(item_id, [])
        rows.append((scan_id, item_id, info.get("name"),
                     listings[0][0] if listings else None,
                     sum(q for _, q in listings), info.get("sell_price"),
                     breakeven.get(item_id)))
    db.executemany("INSERT INTO prices VALUES (?, ?, ?, ?, ?, ?, ?)", rows)
    db.commit()
    return scan_id


# ---------------------------------------------------------------- opportunity finders

def direct_flips(book, items, min_margin):
    out = []
    for item_id, listings in book.items():
        info = items.get(item_id)
        if not info or not info["sell_price"]:
            continue
        sell = info["sell_price"]
        units = profit = spend = 0
        max_price = 0
        for unit, qty in listings:
            if sell - unit < min_margin:
                break
            units += qty
            profit += (sell - unit) * qty
            spend += unit * qty
            max_price = unit
        if units:
            out.append({
                "kind": "flip", "item_id": item_id, "name": info["name"],
                "units": units, "profit": profit, "spend": spend,
                "detail": f"buy up to {fmt(max_price)} each, vendor for {fmt(sell)}",
            })
    return out


def craft_flips(book, items, recipes, min_margin):
    out = []
    for r in recipes:
        product = items.get(r["output"], force=True)
        if not product or not product["sell_price"]:
            continue
        revenue = product["sell_price"] * r.get("yield", 1)
        vendor_cost = r.get("vendor_cost", 0)
        reagents = {int(k): v for k, v in r["reagents"].items()}
        cursors = {i: [list(x) for x in book.get(i, [])] for i in reagents}
        crafts = profit = spend = 0
        max_paid = {i: 0 for i in reagents}
        while crafts < r.get("max_crafts", 2000):
            cost, paid, ok = vendor_cost, {}, True
            for item_id, need in reagents.items():
                cur = cursors[item_id]
                while need > 0:
                    if not cur:
                        ok = False
                        break
                    take = min(need, cur[0][1])
                    cost += cur[0][0] * take
                    paid[item_id] = cur[0][0]
                    cur[0][1] -= take
                    need -= take
                    if cur[0][1] == 0:
                        cur.pop(0)
                if not ok:
                    break
            if not ok or revenue - cost < min_margin:
                break
            crafts += 1
            profit += revenue - cost
            spend += cost
            for i, p in paid.items():
                max_paid[i] = max(max_paid[i], p)
        if crafts:
            caps = ", ".join(
                f"{(items.get(i, force=True) or {}).get('name') or i} ≤ {fmt(p)}"
                for i, p in max_paid.items())
            out.append({
                "kind": "craft", "item_id": r["output"], "name": r["name"],
                "units": crafts, "profit": profit, "spend": spend,
                "detail": f"{crafts}x craft, buy {caps}; vendor for {fmt(revenue)} each",
            })
    return out


# ---------------------------------------------------------------- alerting

def fmt(copper):
    copper = int(round(copper))
    g, rest = divmod(copper, 10000)
    s, c = divmod(rest, 100)
    parts = ([f"{g}g"] if g else []) + ([f"{s}s"] if s else []) + ([f"{c}c"] if c or not (g or s) else [])
    return " ".join(parts)


def notify(cfg, title, body):
    print(f"\n== {title}\n{body}")
    if os.environ.get("TELEGRAM_BOT_TOKEN") and os.environ.get("TELEGRAM_CHAT_ID"):
        try:
            from tgnotify import send
            send(body, title=f"💰 {title}")
        except Exception as e:  # alerting must not kill the scan
            print(f"telegram failed: {e}", file=sys.stderr)
    n = cfg.get("ntfy", {})
    if not n.get("topic"):
        return
    req = urllib.request.Request(
        f"{n.get('server', 'https://ntfy.sh').rstrip('/')}/{n['topic']}",
        data=body.encode(), method="POST")
    req.add_header("Title", title)
    req.add_header("Tags", "moneybag")
    if n.get("token"):
        req.add_header("Authorization", f"Bearer {n['token']}")
    try:
        urllib.request.urlopen(req, timeout=15).close()
    except Exception as e:  # alerting must not kill the scan
        print(f"ntfy failed: {e}", file=sys.stderr)


def select_new(opps, state, cfg, house_id):
    """Only alert on new opportunities, ones that grew a lot, or stale re-alerts."""
    now = time.time()
    realert = cfg.get("realert_hours", 6) * 3600
    seen_keys, fresh = set(), []
    for o in opps:
        key = f"{house_id}:{o['kind']}:{o['item_id']}"
        seen_keys.add(key)
        prev = state.get(key)
        if prev is None or o["profit"] > prev["profit"] * 1.5 or now - prev["ts"] > realert:
            fresh.append(o)
            state[key] = {"profit": o["profit"], "ts": now}
    # drop vanished ones so a reappearance alerts again
    for key in [k for k in state if k.startswith(f"{house_id}:") and k not in seen_keys]:
        del state[key]
    return fresh


# ---------------------------------------------------------------- commands

def make_api(cfg):
    cid, sec = os.environ.get("BNET_CLIENT_ID"), os.environ.get("BNET_CLIENT_SECRET")
    if not (cid and sec):
        sys.exit("Set BNET_CLIENT_ID and BNET_CLIENT_SECRET (from develop.battle.net).")
    return Api(cfg["region"], cid, sec, cfg.get("locale", "en_GB"))


def cmd_houses(cfg, api, args):
    j = api.get(f"/data/wow/ruleset/{cfg['ruleset']}/auctions/", "dynamic")
    print(json.dumps(j, indent=2)[:6000])


def cmd_check_recipes(cfg, api, args):
    items = ItemCache(api, DATA / "items.json", 10**9)
    for r in cfg.get("recipe", []):
        out = items.get(r["output"], force=True) or {}
        regs = ", ".join(
            f"{q}x {(items.get(int(i), force=True) or {}).get('name')}" for i, q in r["reagents"].items())
        print(f"{r['name']:<24} -> API says '{out.get('name')}', vendor {fmt(out.get('sell_price', 0))}"
              f" x{r.get('yield', 1)} | needs {regs}")
    items.save()


def cmd_scan(cfg, api, args):
    items = ItemCache(api, DATA / "items.json", cfg.get("max_new_items_per_run", 2000))
    state_path = DATA / "state.json"
    state = json.loads(state_path.read_text()) if state_path.exists() else {}
    min_profit, min_margin = cfg.get("min_profit", 5000), cfg.get("min_margin_per_unit", 1)
    db = None if args.dry_run else open_db()
    try:
        for house_id in cfg["houses"]:
            book = load_book(api, cfg["ruleset"], house_id)
            if not book:
                print(f"WARNING: house {house_id} returned no listings; wrong house id, "
                      f"ruleset or namespace? (try `ahwatch.py houses`)", file=sys.stderr)
            opps = craft_flips(book, items, cfg.get("recipe", []), min_margin)
            if cfg.get("direct_flips", True):
                opps += direct_flips(book, items, min_margin)
            opps = sorted((o for o in opps if o["profit"] >= min_profit),
                          key=lambda o: -o["profit"])
            print(f"house {house_id}: {len(book)} items listed, {len(opps)} opportunities")
            if db is not None and book:
                record_scan(db, house_id, book, items, cfg.get("recipe", []), opps)
            fresh = opps if args.all else select_new(opps, state, cfg, house_id)
            if fresh:
                lines = [f"+{fmt(o['profit'])} {o['name']} — {o['detail']} (spend {fmt(o['spend'])})"
                         for o in fresh]
                title = f"AH {house_id}: {len(fresh)} opportunit{'y' if len(fresh) == 1 else 'ies'}"
                if args.dry_run:
                    print(f"\n== {title}\n" + "\n".join(lines))
                else:
                    notify(cfg, title, "\n".join(lines))
    finally:
        if db is not None:
            db.close()
        items.save()
        if not args.dry_run:
            state_path.write_text(json.dumps(state))
    if items.fetched >= items.max_new:
        print(f"note: item cache still warming up ({len(items.data)} cached); more next run")


def cmd_loop(cfg, api, args):
    """Scan forever. Failures are logged and retried next interval, never in a tight loop."""
    while True:
        started = time.time()
        print(f"--- scan at {time.strftime('%Y-%m-%d %H:%M:%S')}", flush=True)
        try:
            with open(args.config, "rb") as f:  # pick up config edits without a restart
                cfg = tomllib.load(f)
            cmd_scan(cfg, api, args)
        except Exception:
            traceback.print_exc()
        sys.stdout.flush()
        time.sleep(max(60, args.interval - (time.time() - started)))


def main(argv=None, api=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--config", default=str(DATA / "config.toml"))
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("houses", help="list auction houses for the configured ruleset")
    sub.add_parser("check-recipes", help="resolve recipe item IDs to names and vendor prices")
    s = sub.add_parser("scan", help="scan houses and alert on opportunities")
    s.add_argument("--dry-run", action="store_true", help="print only, no alerts or state")
    s.add_argument("--all", action="store_true", help="show all, not just new ones")
    lp = sub.add_parser("loop", help="scan every --interval seconds (for the container)")
    lp.add_argument("--interval", type=int, default=3600)
    lp.set_defaults(dry_run=False, all=False)
    args = p.parse_args(argv)
    with open(args.config, "rb") as f:
        cfg = tomllib.load(f)
    api = api or make_api(cfg)
    {"houses": cmd_houses, "check-recipes": cmd_check_recipes, "scan": cmd_scan,
     "loop": cmd_loop}[args.cmd](cfg, api, args)


if __name__ == "__main__":
    main()
