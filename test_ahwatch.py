"""Offline tests: a fake Battle.net API, no credentials or network needed.

Run: python -m unittest -v test_ahwatch
"""
import json
import os
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path

TMP = Path(tempfile.mkdtemp())
os.environ["TINKER_DATA"] = str(TMP)
os.environ.pop("TELEGRAM_BOT_TOKEN", None)

import ahwatch  # noqa: E402
import web  # noqa: E402

SILK, SILK_BANDAGE, JUNK = 4306, 6450, 999

ITEMS = {
    SILK: {"name": "Silk Cloth", "sell_price": 150},
    SILK_BANDAGE: {"name": "Silk Bandage", "sell_price": 400},
    JUNK: {"name": "Junk Ring", "sell_price": 5000},
}


class FakeApi:
    def __init__(self, silk_price=99, junk_qty=2):
        self.silk_price, self.junk_qty = silk_price, junk_qty
        self.calls = []

    def get(self, path, namespace):
        self.calls.append(path)
        if path.startswith("/data/wow/item/"):
            return ITEMS.get(int(path.rsplit("/", 1)[1]))
        if path.endswith("/commodities"):
            return {"auctions": [
                {"item": {"id": SILK}, "quantity": 20, "unit_price": self.silk_price},
                {"item": {"id": SILK}, "quantity": 100, "unit_price": 500},  # too expensive
            ]}
        if "/auctions/" in path:
            return {"auctions": [
                {"item": {"id": JUNK}, "quantity": self.junk_qty, "buyout": 1500 * self.junk_qty},
                {"item": {"id": JUNK}, "quantity": 1},  # bid-only, ignored
            ]}
        return None


CONFIG = """
region = "eu"
ruleset = 2
houses = [110]
min_profit = 100
realert_hours = 6
[[recipe]]
name = "Silk Bandage"
output = 6450
reagents = { 4306 = 1 }
"""


def scan(api, *extra):
    (TMP / "config.toml").write_text(CONFIG)
    ahwatch.main(["scan", *extra], api=api)


class Finders(unittest.TestCase):
    def setUp(self):
        api = FakeApi()
        self.book = ahwatch.load_book(api, 2, 110)
        self.items = ahwatch.ItemCache(api, TMP / "unused.json", 100)

    def test_book_per_unit_and_sorted(self):
        self.assertEqual(self.book[SILK], [(99, 20), (500, 100)])
        self.assertEqual(self.book[JUNK], [(1500.0, 2)])

    def test_craft_flip_walks_order_book(self):
        recipes = [{"name": "Silk Bandage", "output": SILK_BANDAGE, "reagents": {str(SILK): 1}}]
        [o] = ahwatch.craft_flips(self.book, self.items, recipes, 1)
        self.assertEqual(o["units"], 20)  # stops at the 500c listing
        self.assertEqual(o["profit"], 20 * (400 - 99))
        self.assertIn("Silk Cloth ≤ 99c", o["detail"])

    def test_direct_flip(self):
        flips = {o["item_id"]: o for o in ahwatch.direct_flips(self.book, self.items, 1)}
        self.assertEqual(flips[JUNK]["profit"], 2 * (5000 - 1500))
        self.assertEqual(flips[SILK]["units"], 20)  # 99c < 150c vendor
        self.assertNotIn(SILK_BANDAGE, flips)


class ScanFlow(unittest.TestCase):
    def setUp(self):
        for f in ("state.json", "history.db", "items.json"):
            (TMP / f).unlink(missing_ok=True)

    def test_alerts_once_then_dedups_and_records_history(self):
        sent = []
        orig = ahwatch.notify
        ahwatch.notify = lambda cfg, title, body: sent.append(body)
        try:
            scan(FakeApi())
            scan(FakeApi())                       # same opportunities: no new alert
            scan(FakeApi(junk_qty=4))             # junk flip doubled: alert again
        finally:
            ahwatch.notify = orig
        self.assertEqual(len(sent), 2)
        self.assertIn("Silk Bandage", sent[0])
        self.assertIn("Junk Ring", sent[1])
        self.assertNotIn("Silk Bandage", sent[1])

        db = ahwatch.open_db()
        self.assertEqual(db.execute("SELECT COUNT(*) FROM scans").fetchone()[0], 3)
        self.assertEqual(db.execute("SELECT COUNT(*) FROM prices WHERE item_id = ?",
                                    (SILK,)).fetchone()[0], 3)
        db.close()

    def test_dry_run_writes_no_state_or_history(self):
        scan(FakeApi(), "--dry-run")
        self.assertFalse((TMP / "state.json").exists())
        self.assertFalse((TMP / "history.db").exists())

    def test_web_endpoints(self):
        orig, ahwatch.notify = ahwatch.notify, lambda *a: None
        try:
            scan(FakeApi())
            scan(FakeApi(silk_price=120))
        finally:
            ahwatch.notify = orig
        srv = web.ThreadingHTTPServer(("127.0.0.1", 0), web.Handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{srv.server_port}"
        try:
            get = lambda p: json.load(urllib.request.urlopen(base + p))
            cur = get("/api/current")
            [h] = cur["houses"]
            self.assertEqual(h["house"], 110)
            self.assertEqual(h["scans_7d"], 2)
            craft = next(o for o in h["opps"] if o["kind"] == "craft")
            self.assertEqual(craft["seen_scans_7d"], 2)
            self.assertEqual(craft["profit"], 20 * (400 - 120))  # latest scan
            tr = get("/api/trends?house=110&days=7")
            silk = next(e for e in tr["prices"] if e["item_id"] == SILK)
            self.assertEqual([p[1] for p in silk["points"]], [99, 120])
            self.assertEqual(len(tr["profit"]), 2)
            page = urllib.request.urlopen(base + "/").read().decode()
            self.assertIn("Tinker Forever", page)
        finally:
            srv.shutdown()


if __name__ == "__main__":
    unittest.main()
