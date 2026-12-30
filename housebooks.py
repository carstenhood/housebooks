"""Set up, update and open HouseBooks.

new and update take a full Monarch CSV, or a JSON list of posted transactions from any source:
  [{"id": "1001", "date": "2026-01-10", "amount": -24.5, "account": "Everyday", "merchant": "Sunbeam Market",
    "category": "Groceries", "description": "SUNBEAM MARKET", "notes": ""}]
Only date, amount, account and merchant are required. Spending is negative, though some card exports show it
as positive. A file can cover any accounts and dates. Importing adds what's new, and never removes saved
transactions or changes edits to them.
"""

import argparse
import csv
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from decimal import Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "scripts"))
import books


def read(p):
    return json.loads(p.read_text(encoding="utf-8"))


def write(p, value):
    p.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")


def run(folder, script, *args):
    subprocess.run(
        [sys.executable, str(ROOT / "scripts" / script), "--book", folder.name, *args],
        env=dict(os.environ, HOUSEBOOKS_HOME=str(folder.parent)),
        check=True,
    )


def starter(name, start):
    seed = read(ROOT / "starter.json")
    categories = []

    def add(members):
        """Each value is an icon, then an optional description."""
        for name, text in members.items():
            icon, _, description = text.partition(" ")
            categories.append({"name": name, "description": description, "icon": icon,
                               "active": {"from": None, "to": None}})
        return list(members)

    def group(item):
        key, title, note, members = item
        node = {"id": key, "name": title, "notes": note}
        if isinstance(members, list):
            node["children"] = [group(child) for child in members]
        else:
            node["categories"] = add(members)
        return node

    tree = []
    for item in seed["groups"]:
        tree.extend(add(item) if isinstance(item, dict) else [group(item)])
    return {
        "book": {"name": name, "short": name},
        "dataStart": start,
        "feed": {"kind": "file"},
        "tree": tree,
        "categories": categories,
        "presets": seed["presets"],
        "categoryAliases": seed["aliases"],
        "owners": ["Shared"],
        "accounts": [],
        "tags": ["Review"],
        "followUpTags": ["Review"],
        "consultants": [],
        "reviewTagMigrated": True,
        "importUncertainCategories": ["Unknown", "Cash withdrawals", "Account transfer"],
    }


def load_feed(path):
    if path.suffix.lower() == ".csv":
        with path.open(encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            required = {"Date", "Merchant", "Account", "Amount", "Category", "Original Statement"}
            if not required.issubset(reader.fieldnames or []):
                raise ValueError(
                    "Use a full Monarch CSV, or convert other sources to JSON (see --help). Missing "
                    + ", ".join(sorted(required.difference(reader.fieldnames or [])))
                )
            rows = []
            for r in reader:
                if None in r or None in r.values():
                    raise ValueError(f"Malformed CSV row near line {reader.line_num}")
                if r.get("Pending", "").lower() in ("true", "yes", "pending", "1"):
                    continue
                rows.append(
                    {
                        "id": r.get("Id") or r.get("ID") or r.get("Transaction ID") or None,
                        "date": r["Date"],
                        "account": r["Account"],
                        "merchant": r["Merchant"],
                        "category": r["Category"],
                        "description": r["Original Statement"],
                        "amount": r["Amount"],
                        "tags": [t.strip() for t in r.get("Tags", "").split(",") if t.strip()],
                        "notes": r.get("Notes", ""),
                        "owner": r.get("Owner", ""),
                        "reviewed": r.get("Reviewed", "").lower() == "reviewed",
                    }
                )
    else:
        source = read(path)
        rows = [r for r in (source["rows"] if isinstance(source, dict) else source) if not r.get("pending")]
    if not rows:
        raise ValueError("No posted transactions found.")
    ids = set()
    for r in rows:
        r["date"] = dt.date.fromisoformat(r["date"]).isoformat()
        amount = Decimal(str(r["amount"]).strip().replace(",", "").replace("$", ""))
        if not amount.is_finite() or amount != amount.quantize(Decimal("0.01")):
            raise ValueError("Expected a signed amount in dollars and cents.")
        r["amount"] = float(amount)
        for k in ("merchant", "account", "category", "owner"):
            r[k] = (r.get(k) or "").strip()
        r["description"] = r.get("description") or r.get("cleansed_description") or ""
        r["notes"] = r.get("notes") or ""
        if not isinstance(r.get("tags", []), list) or not all(
            isinstance(t, str) for t in r.get("tags", [])
        ):
            raise ValueError("Expected a list of tag names.")
        if not r["account"] or not r["merchant"]:
            raise ValueError("Every row needs an account and merchant.")
        if r.get("id") is not None:
            r["id"] = str(r["id"]).strip()
            if not r["id"] or r["id"] in ids:
                raise ValueError("Missing or duplicate transaction ID.")
            ids.add(r["id"])
    dates = [r["date"] for r in rows]
    return {"start": min(dates), "end": max(dates), "rows": rows}


def update_config(config, rows):
    accounts = {a["name"]: a for a in config["accounts"]}
    for row in sorted(rows, key=lambda t: t["date"]):
        name = row["account"]
        owner = row["owner"] or accounts.get(name, {}).get("owner") or config["owners"][0]
        if owner not in config["owners"]:
            config["owners"].append(owner)
        account = accounts.setdefault(name, {"name": name, "owner": owner, "start": row["date"]})
        account["start"] = min(account["start"], row["date"])
        for tag in row.get("tags", []):
            if tag not in config["tags"]:
                config["tags"].append(tag)
    config["accounts"] = list(accounts.values())


def ingest(home, book, feed, new, demo=False):
    dest = home / book
    if dest.is_symlink():
        raise ValueError("Use a local book directory.")
    if new and dest.exists():
        raise ValueError(f"{book} already exists. Use update for another import.")
    if not new and not (dest / "config.json").is_file():
        raise ValueError("Create the book first with new.")
    home.mkdir(mode=0o700, parents=True, exist_ok=True)
    lock = books.write_lock(home if new else dest)
    with lock, tempfile.TemporaryDirectory(dir=home, prefix=".import-") as tmp:
        stage = Path(tmp) / book
        stage.mkdir()
        rows = feed["rows"]
        first = min(r["date"] for r in rows)
        if new:
            config = starter("Demo" if demo else book.replace("-", " ").title(), first)
            write(stage / "counterparties.json", [])
            (stage / "NOTES.md").write_text(
                "# Household notes\n\nRecord confirmed category boundaries and household preferences here.\n"
            )
        else:
            for name in ["config", "overlay", "transactions", "counterparties"]:
                shutil.copyfile(dest / (name + ".json"), stage / (name + ".json"))
            for name in ["checks", "inputs"]:
                (dest / name).mkdir(exist_ok=True)
                (stage / name).symlink_to(dest / name)
            config = read(stage / "config.json")
            config["dataStart"] = min(config["dataStart"], first)
        update_config(config, rows)
        write(stage / "config.json", config)
        path = Path(tmp) / "feed.json"
        write(path, feed)
        run(stage, "import.py", "--batch-out", stage / "batch.json", path)
        saved = read(stage / "transactions.json")
        unmatched = [t for t in saved["rows"] if t.pop("missing", None)]
        write(stage / "transactions.json", saved)
        if demo:
            from demo import decorate

            decorate(stage)
        run(stage, "lint.py")
        if new:
            stage.rename(dest)
        else:
            backup = home / ".backups" / book / dt.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            backup.mkdir(parents=True)
            for file in stage.glob("*.json"):
                if (dest / file.name).exists():
                    shutil.copy2(dest / file.name, backup / file.name)
            try:
                for file in stage.glob("*.json"):
                    os.replace(file, dest / file.name)
            except BaseException:
                for file in backup.glob("*.json"):
                    shutil.copy2(file, dest / file.name)
                raise
            print("Previous files:", backup)
        print("Book:", dest)
        if not demo:
            print(f"Review what's new: python3 scripts/pull.py --book {book} review --batch {dest / 'batch.json'}")
        accounts = {r["account"] for r in rows}
        unmatched = [t for t in unmatched if t["account"] in accounts]
        if unmatched:
            print(f"Kept {len(unmatched)} saved transactions from these accounts and dates that aren't in this file.")
            print("Check for duplicates if the source or its wording changed:")
            for t in unmatched[:20]:
                print(" ", t["id"], t["date"], t["account"], t["merchant"], t["amount"])


def serve(home, port):
    if not any(home.glob("*/config.json")):
        raise ValueError(
            "No books yet. Try 'python3 housebooks.py demo' or 'python3 housebooks.py new FILE.csv'."
        )
    books.DATA_ROOT = str(home)
    import server

    try:
        server.serve(port)
    except KeyboardInterrupt:
        pass


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    actions = parser.add_subparsers(dest="action")
    for verb in ("demo", "serve", "new", "update"):
        p = actions.add_parser(verb)
        if verb in ("new", "update"):
            p.add_argument("file", type=Path)
            p.add_argument("--book", default="home")
        else:
            p.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    home = Path(books.DATA_ROOT)
    if args.action == "demo":
        from demo import example

        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            ingest(folder, "demo", example(), True, True)
            serve(folder, args.port)
    elif args.action in ("new", "update"):
        if not re.fullmatch("[a-z0-9_-]+", args.book):
            parser.error("Use lowercase letters, digits, underscores and hyphens for book IDs.")
        ingest(home, args.book, load_feed(args.file.expanduser()), args.action == "new")
    else:
        serve(home, getattr(args, "port", 8765))


if __name__ == "__main__":
    try:
        main()
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        AttributeError,
        InvalidOperation,
        subprocess.CalledProcessError,
    ) as exc:
        sys.exit(f"HouseBooks: {exc}")
