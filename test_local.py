"""Run python3 -m unittest from the toolkit. All data here is fictional."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HEADER = "Date,Merchant,Category,Account,Original Statement,Amount,Owner,Notes,Reviewed\n"
SALE = "2026-03-14,Sunbeam Market,Groceries,Blue card,SUNBEAM,-28.21,Alex,Food,Reviewed\n"
EXTRA = "2026-03-15,Novelty Store,Odd label,Cash card,NOVELTY,-8,Riley,,Reviewed\n"


class LocalTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.home = self.root / "storage"
        self.book = self.home / "home"
        self.csv = self.root / "feed.csv"

    def call(self, *args, ok=True):
        result = subprocess.run(
            [sys.executable, *args],
            cwd=ROOT,
            capture_output=True,
            check=False,
            text=True,
            env=dict(os.environ, HOUSEBOOKS_HOME=str(self.home)),
        )
        self.assertEqual(result.returncode == 0, ok, result.stdout + result.stderr)
        return result.stdout

    def get(self, name):
        return json.loads((self.book / (name + ".json")).read_text())

    def test_import(self):
        self.csv.write_text(HEADER + SALE)
        self.call("housebooks.py", "new", self.csv)
        self.call("housebooks.py", "new", self.csv, ok=False)
        config = self.get("config")
        self.assertEqual(len(config["accounts"]), 1)
        config["book"]["name"] = "My book"
        (self.book / "config.json").write_text(json.dumps(config))
        overlay = self.get("overlay")
        row = next(iter(overlay.values()))
        row.update(
            notes="Household edit",
            splits=[{"category": "Groceries", "amount": -18.21}, {"category": "Gifts", "amount": -10}],
        )
        (self.book / "overlay.json").write_text(json.dumps(overlay))
        self.csv.write_text(HEADER + SALE + EXTRA)
        self.call("housebooks.py", "update", self.csv)
        self.assertEqual(self.get("config")["book"]["name"], "My book")
        self.assertEqual(len(self.get("config")["accounts"]), 2)
        self.assertEqual(len(self.get("transactions")["rows"]), 2)
        after = self.get("overlay")
        self.assertEqual(after[next(iter(overlay))], row)
        extra = after[self.get("batch")["ids"][0]]
        self.assertTrue(extra["unsure"])
        self.assertEqual(extra["category"], "Unknown")
        self.call("scripts/pull.py", "--book", "home", "review", "--batch", self.book / "batch.json")
        self.call("housebooks.py", "update", self.csv)
        self.assertEqual(self.get("batch")["ids"], [])
        self.assertEqual(self.get("overlay"), after)
        self.csv.write_text(HEADER + EXTRA)
        self.call("housebooks.py", "update", self.csv, ok=False)
        self.assertEqual(self.get("overlay"), after)
        self.call("scripts/lint.py", "--book", "home")

    def test_snapshot(self):
        p = self.root / "feed.json"
        row = {
            "id": "123456789123456789",
            "date": "2026-03-14",
            "merchant": "Blue Cafe",
            "category": "Restaurants",
            "account": "Blue",
            "description": "BLUE CAFE",
            "amount": -3.20,
        }
        data = {
            "start": row["date"],
            "end": row["date"],
            "rows": [row, dict(row, pending=True, id="pending")],
        }
        p.write_text(json.dumps(data))
        self.call("housebooks.py", "new", p)
        self.assertEqual(self.get("transactions")["rows"][0]["externalId"], row["id"])
        self.assertEqual([v["category"] for v in self.get("overlay").values()], ["Eateries"])
        data["rows"].append(row)
        p.write_text(json.dumps(data))
        self.call("housebooks.py", "update", p, ok=False)
        self.assertEqual(len(self.get("transactions")["rows"]), 1)

    def test_category_descriptions_are_optional(self):
        self.csv.write_text(HEADER + SALE)
        self.call("housebooks.py", "new", self.csv)
        cfg = self.get("config")
        cfg["categories"][0]["description"] = ""
        cfg["categories"][1].pop("description")
        (self.book / "config.json").write_text(json.dumps(cfg))
        output = self.call("scripts/lint.py", "--book", "home")
        self.assertNotIn("categories without a description", output)
        cfg["categories"][0]["description"] = "x" * 241
        (self.book / "config.json").write_text(json.dumps(cfg))
        self.assertIn("cap 240", self.call("scripts/lint.py", "--book", "home", ok=False))

    def test_book_order(self):
        for name, order in (("first", 2), ("second", None)):
            book = self.home / name
            book.mkdir(parents=True)
            (book / "config.json").write_text(json.dumps({"book": {"name": name, "order": order}}))
        code = "import json, server; print(json.dumps(server.book_list({'first': {'name': 'Renamed'}})))"
        listed = {b["id"]: b for b in json.loads(self.call("-c", code))}
        self.assertEqual(listed["first"]["name"], "Renamed")
        self.assertEqual(listed["first"]["sort_order"], 2)
        self.assertIsNone(listed["second"]["sort_order"])

    def test_review_rules(self):
        from scripts.review import convert_review_tags, review_problems

        row = {"tags": ["Ask Alex", "Unsure", "Keep"], "consultations": {"Alex": "discussed"}}
        self.assertEqual(convert_review_tags(row), {
            "tags": ["Ask Alex", "Keep"], "unsure": True, "consultations": {"Alex": "discussed"}
        })
        result = convert_review_tags(row, reviewers={"ask alex": "Alex"})
        self.assertEqual(result["tags"], ["Keep"])
        self.assertEqual(result["consultations"], {"Alex": "discussed"})
        self.assertFalse(list(review_problems(result, [], other_reviewers=["Alex"])))
        self.assertTrue(list(review_problems(result, [])))

    def test_template(self):
        from housebooks import starter

        cfg = starter("Home", "2026-01-01")
        names = [c["name"] for c in cfg["categories"]]
        self.assertEqual(len(names), len(set(names)))
        self.assertTrue(set(cfg["categoryAliases"].values()) <= set(names))
        self.assertTrue(all(c["description"] for c in cfg["categories"]))

    def test_split_validation(self):
        self.csv.write_text(HEADER + SALE)
        self.call("housebooks.py", "new", self.csv)
        original = self.get("overlay")
        next(iter(original.values()))["splits"] = [
            {"category": "Groceries", "amount": -18.20},
            {"category": "Gifts", "amount": -10},
        ]
        (self.book / "overlay.json").write_text(json.dumps(original))
        output = self.call("scripts/lint.py", "--book", "home", ok=False)
        self.assertIn("split", output)

    def test_demo_is_disposable(self):
        from housebooks import ingest
        from scripts.demo import example

        ingest(self.home, "demo", example(), True, True)
        self.assertFalse(self.book.exists())
        sample = json.loads((self.home / "demo" / "overlay.json").read_text())
        self.assertTrue(any(item.get("splits") for item in sample.values()))
        self.assertTrue(any(item.get("consultations") for item in sample.values()))
        self.assertTrue(any(item.get("unsure") for item in sample.values()))
