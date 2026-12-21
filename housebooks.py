"""HouseBooks Local. Run with --help for commands."""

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

    def group(item):
        key, title, note, members = item
        node = {"id": key, "name": title, "notes": note}
        if isinstance(members, list):
            node["children"] = [group(child) for child in members]
        else:
            node["categories"] = list(members)
            categories.extend(
                {"name": n, "description": d, "icon": "", "active": {"from": None, "to": None}}
                for n, d in members.items()
            )
        return node

    tree = [group(item) for item in seed["groups"]]
    return {
        "book": {"name": name, "short": name},
        "dataStart": start,
        "feed": {"kind": "monarch-csv"},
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
                    "Use the full Monarch transaction CSV. Missing "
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
        start, end = "0001-01-01", "9999-12-31"
    else:
        source = read(path)
        start, end = source["start"], source["end"]
        rows = [r for r in source["rows"] if not r.get("pending")]
    start, end = dt.date.fromisoformat(start).isoformat(), dt.date.fromisoformat(end).isoformat()
    if not rows:
        raise ValueError("No posted transactions found.")
    ids = set()
    for r in rows:
        r["date"] = dt.date.fromisoformat(r["date"]).isoformat()
        if not start <= r["date"] <= end:
            raise ValueError("Transaction outside snapshot range.")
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
    return {"start": start, "end": end, "rows": rows}


def update_config(config, rows):
    accounts = {a["name"]: a for a in config["accounts"]}
    for row in sorted(rows, key=lambda t: t["date"]):
        owner = row["owner"] or "Shared"
        if owner not in config["owners"]:
            config["owners"].append(owner)
        name = row["account"]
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
    with books.write_lock(str(home)), tempfile.TemporaryDirectory(dir=home, prefix=".import-") as tmp:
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
            config = read(stage / "config.json")
            known = {a["name"] for a in config["accounts"]}
            if not known.intersection(r["account"] for r in rows):
                raise ValueError("No accounts match this book. Check the selected household.")
            config["dataStart"] = min(config["dataStart"], first)
        update_config(config, rows)
        write(stage / "config.json", config)
        path = Path(tmp) / "monarch.json"
        write(path, feed)
        run(stage, "import.py", "--batch-out", stage / "batch.json", path)
        result = read(stage / "transactions.json")["rows"]
        if any(t.get("missing") for t in result):
            raise ValueError(
                "Existing rows disappeared. Check the household and date range. No changes saved."
            )
        if not new:
            previous = read(dest / "overlay.json")
            updated = read(stage / "overlay.json")
            if any(updated.get(k) != v for k, v in previous.items()):
                raise ValueError("The import would alter existing edits. No changes saved.")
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


def serve(home, port):
    if not any(home.glob("*/config.json")):
        raise ValueError(
            "No books yet. Try 'python3 housebooks.py demo' or 'python3 housebooks.py new FILE.csv'."
        )
    print(f"Open http://127.0.0.1:{port}  (Ctrl+C stops the server)", flush=True)
    try:
        subprocess.run(
            [sys.executable, str(ROOT / "server.py"), str(port)],
            env=dict(os.environ, HOUSEBOOKS_HOME=str(home)),
            check=True,
        )
    except KeyboardInterrupt:
        pass


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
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
