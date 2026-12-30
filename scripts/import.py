#!/usr/bin/env python3
"""Import a feed CSV into a book's transactions.json and seed overlay entries.

Usage: python3 scripts/import.py --book <name> [feed.csv | snapshot.json ...]
Defaults to the newest CSV under the book's inputs folder (config.inputs). A CSV is treated as
the whole feed. A JSON snapshot covers only its own date window
({"start", "end", "rows": [...]}): rows outside the window are left alone, and
only rows inside it can be flagged missing. Re-runnable: existing
rows are matched by externalId, then by fingerprint; their ids and overlay
entries are preserved. Also copies check images from inputs/checks and links
them by check number.

Adapters: add a function that yields normalized dicts and register it in
ADAPTERS keyed by a header signature.
"""
import argparse, csv, json, sys, glob, os, re, hashlib, shutil, datetime, collections
import books
from review import convert_review_tags
from counterparties import Counterparties, read_directory

ap = books.add_arg(argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter))
ap.add_argument("--preserve-feed-labels", action="store_true",
                help="Keep unfamiliar source categories for books that review them after import.")
ap.add_argument("--batch-out", help="write IDs of newly imported rows for pull coverage")
ap.add_argument("files", nargs="*", help="feed CSVs or API snapshots; default: newest CSV under config.inputs")
ARGS = ap.parse_args()
DATA, TXNS, OVERLAY, CONFIG = books.paths(ARGS.book)
_cfg = json.load(open(CONFIG))
INPUTS = os.path.expanduser(_cfg.get("inputs") or os.path.join(DATA, "inputs"))  # read-only; raw exports + check images
OWNER_MAP = _cfg.get("ownerMap", {})  # feed owner name -> book owner

# ---------- adapters ----------
def adapter_monarch(rows):
    for r in rows:
        yield {
            "externalId": r.get("Id") or None,
            "date": r["Date"],
            "amount": round(float(r["Amount"]), 2),
            "merchant": r["Merchant"].strip(),
            "description": r.get("Original Statement", "").strip(),
            "account": r["Account"].strip(),
            "feed": {
                "category": r.get("Category", "").strip(),
                "notes": r.get("Notes", "").strip(),
                "tags": [t.strip() for t in r.get("Tags", "").split(",") if t.strip()],
                "reviewed": r.get("Reviewed", "") == "Reviewed",
                "owner": OWNER_MAP.get(r.get("Owner", ""), r.get("Owner", "")),
            },
        }

def adapter_snapshot(rows):
    """Rows pulled from the aggregator's API: id, date, amount, account, merchant, category."""
    for r in rows:
        yield {
            "externalId": r.get("id") or None,
            "date": r["date"],
            "amount": round(float(r["amount"]), 2),
            "merchant": r["merchant"].strip(),
            "description": (r.get("description") or "").strip(),
            "account": r["account"].strip(),
            "feed": {"category": r.get("category", "").strip(), "notes": r.get("notes", ""),
                     "tags": r.get("tags", []), "reviewed": bool(r.get("reviewed")), "owner": r.get("owner", "")},
        }

ADAPTERS = {frozenset(["Date", "Merchant", "Category", "Account", "Original Statement", "Amount"]): adapter_monarch}

def pick_adapter(header):
    h = set(header)
    for sig, fn in ADAPTERS.items():
        if sig <= h: return fn
    sys.exit(f"no adapter for columns: {sorted(h)}")

# ---------- helpers ----------
def load(path, default):
    return json.load(open(path)) if os.path.exists(path) else default

def save(path, obj):
    tmp = path + ".tmp"
    json.dump(obj, open(tmp, "w"), indent=1, ensure_ascii=False)
    os.replace(tmp, path)

def fingerprint(t):
    key = f"{t['account']}|{t['date']}|{t['amount']:.2f}|{t['description'].lower()}"
    return hashlib.sha1(key.encode()).hexdigest()

def new_id(fp, n):
    return "t_" + hashlib.sha1(f"{fp}|{n}".encode()).hexdigest()[:10]

CHECK_RE = re.compile(r"check[^0-9]{0,4}(\d{2,5})", re.I)
def check_number(t):
    for s in (t["description"], t["merchant"]):
        m = CHECK_RE.search(s)
        if m: return m.group(1)
    return None

def newest_csv():
    files = [f for f in glob.glob(os.path.join(INPUTS, "**", "*.csv"), recursive=True)
             if os.sep + "checks" + os.sep not in f and os.sep + "imported" + os.sep not in f]
    if not files: sys.exit(f"no CSV found under {INPUTS}")
    return max(files, key=os.path.getmtime)

# ---------- main ----------
def main():
    paths = ARGS.files or [newest_csv()]
    now = datetime.datetime.now().isoformat(timespec="seconds")
    existing = load(TXNS, {"rows": []})["rows"]
    overlay = load(OVERLAY, {})
    config = load(CONFIG, {})
    acct_owner = {a["name"]: a["owner"] for a in config.get("accounts", [])}
    # the feed names categories in Title Case; the book may spell the same ones in sentence case
    book_cat = {c["name"].lower(): c["name"] for c in config.get("categories", [])}
    counterparties = Counterparties(read_directory(DATA, config))
    aliases = {k.lower(): v for k,v in config.get("categoryAliases", {}).items()}
    legacy_review = config.get("importReview", {})
    uncertain_categories = set(config.get("importUncertainCategories", legacy_review.get("categories", [])))
    cutoff = config.get("dataStart")  # rows dated before this are dropped, now and on every import

    by_ext = {r["externalId"]: r for r in existing if r.get("externalId")}
    by_fp = collections.defaultdict(list)
    for r in existing: by_fp[fingerprint(r)].append(r)

    incoming, windows = [], []
    for p in paths:
        if p.endswith(".json"):
            snap = json.load(open(p))
            windows.append((snap["start"], snap["end"]))
            incoming.extend(adapter_snapshot(snap["rows"]))
            continue
        windows.append(None)
        with open(p, newline="", encoding="utf-8-sig") as f:
            reader = csv.DictReader(f)
            incoming.extend(pick_adapter(reader.fieldnames)(list(reader)))
    # a full CSV covers everything; snapshots only cover their own date range
    covered = (lambda d: True) if None in windows else (lambda d: any(a <= d <= b for a, b in windows))

    if cutoff:
        n_cut = sum(1 for t in incoming if t["date"] < cutoff)
        incoming = [t for t in incoming if t["date"] >= cutoff]
        existing = [r for r in existing if r["date"] >= cutoff]
    else:
        n_cut = 0
    incoming_ids = {t["externalId"] for t in incoming if t.get("externalId")}
    reserved_ids = {by_ext[external_id]["id"] for external_id in incoming_ids & by_ext.keys()}
    used_ids = {r["id"] for r in existing}
    seen_ids, out, n_new, n_upd = set(), [], 0, 0
    fp_counter = collections.Counter()
    new_ids = []
    for t in incoming:
        fp = fingerprint(t)
        match = by_ext.get(t["externalId"]) if t.get("externalId") else None
        if not match:
            cands = [r for r in by_fp.get(fp, []) if r["id"] not in seen_ids and r["id"] not in reserved_ids]
            match = cands[0] if cands else None
        if match:
            t["id"] = match["id"]; n_upd += 1
            if not t["description"]: t["description"] = match.get("description", "")
        else:
            fp_counter[fp] += 1
            tid = new_id(fp, fp_counter[fp])
            while tid in used_ids:
                fp_counter[fp] += 1
                tid = new_id(fp, fp_counter[fp])
            t["id"] = tid
            new_ids.append(tid)
            used_ids.add(tid)
            n_new += 1
            f = t["feed"]
            label = f["category"].lower()
            fallback = f["category"] if ARGS.preserve_feed_labels else "Unknown"
            category = book_cat.get(label, aliases.get(label, fallback))
            if not f["reviewed"]:
                party = counterparties.find(t) or {}
                category = party.get("statementCategories", {}).get(t["description"].lower(), party.get("category", category))
            if not ARGS.preserve_feed_labels or (not f["reviewed"] and ("Unknown" in uncertain_categories or legacy_review)):
                category = book_cat.get(category.lower(), "Unknown")
            ov = {"category": category, "notes": f["notes"], "tags": list(f["tags"]),
                  "reviewed": f["reviewed"], "updatedAt": now}
            unknown = not category or category == "Unknown"
            if (unknown and not ARGS.preserve_feed_labels) or (not f["reviewed"] and (unknown or category in uncertain_categories)):
                ov["unsure"] = True
            ov.update(convert_review_tags(ov))
            if f.get("owner") and f["owner"] != acct_owner.get(t["account"]): ov["owner"] = f["owner"]
            overlay.setdefault(t["id"], ov)
        seen_ids.add(t["id"]); out.append(t)

    # keep rows that vanished from the feed, flagged; rows outside a snapshot's window pass through
    missing = [dict(r, missing=True) for r in existing if r["id"] not in seen_ids and covered(r["date"])]
    out.extend(missing)
    out.extend(r for r in existing if r["id"] not in seen_ids and not covered(r["date"]))
    out.sort(key=lambda r: (r["date"], r["id"]), reverse=True)

    # check images: copy + link by number
    n_checks = 0
    os.makedirs(os.path.join(DATA, "checks"), exist_ok=True)
    imgs = {}
    for img in glob.glob(os.path.join(INPUTS, "checks", "*")):
        m = CHECK_RE.search(os.path.basename(img))
        if not m: continue
        dest = os.path.join(DATA, "checks", os.path.basename(img))
        if not os.path.exists(dest): shutil.copy2(img, dest)
        imgs[m.group(1)] = "checks/" + os.path.basename(img)
    for t in out:
        num = check_number(t)
        if num and num in imgs and not overlay.get(t["id"], {}).get("checkImage"):
            overlay.setdefault(t["id"], {})["checkImage"] = imgs[num]; n_checks += 1

    keep = {t["id"] for t in out}
    n_pruned = len([k for k in overlay if k not in keep])
    overlay = {k: v for k, v in overlay.items() if k in keep}

    if ARGS.batch_out:
        save(ARGS.batch_out, {"book": os.path.basename(DATA), "ids": new_ids})
    save(TXNS, {"importedAt": now, "sources": [os.path.basename(p) for p in paths], "rows": out})
    save(OVERLAY, overlay)
    print(f"import [{os.path.basename(DATA)}]: {len(out)} rows ({n_new} new, {n_upd} updated, {len(missing)} kept that aren't in this feed), "
          f"{n_checks} check images linked, {len(imgs)} images available"
          + (f", {n_cut} rows before {cutoff} dropped, {n_pruned} overlay entries pruned" if cutoff else ""))

if __name__ == "__main__":
    with books.write_lock(DATA):
        main()
