#!/usr/bin/env python3
"""Helpers for pulling the feed through an API connector and categorizing what came in.
All commands take --book <name> before the subcommand.

  python3 scripts/pull.py --book home window
      Date window to pull (two weeks of overlap with the newest row, through today),
      account aliases, and the rows already known inside that window.

  python3 scripts/pull.py build --start S --end E [--out PATH] < rows.txt
      Turn compact lines into a snapshot for scripts/import.py. One line per feed row:
        <feed id>                                      known row, unchanged
        <feed id>|date|amount|account|merchant|category[|statement]
      account may be an alias from `window` or a full account name.

  python3 scripts/pull.py review --since DATE
      Rows since DATE with category history from outside the requested scope. Marks history
      agreement (=), disagreement (!) and rows without category history (?).

  python3 scripts/pull.py apply [--by user] < edits.txt
      Write categories and notes to overlay.json. One line per row:
        <feed id or t_ id>|category|note        (note optional; empty keeps the current note)
      A note is marked as Claude's (noteBy: claude) unless --by user: use that when the
      household supplied the fact. Use --attention to add the Review tag, --unsure or --good to set or clear Unsure, and --ask PERSON
      to open a consultation on these rows. For review-only edits, pass one ID per line.
"""
import argparse, collections, datetime, json, os, re, sys, tempfile
import books, limits
from counterparties import Counterparties, digest, read_directory
import directory_edits

DATA = TXNS = OVERLAY = CONFIG = None  # set from --book in main()
OVERLAP_DAYS = 14

def load(path): return json.load(open(path))

def save(path, obj):
    tmp = path + ".tmp"
    json.dump(obj, open(tmp, "w"), indent=1, ensure_ascii=False)
    os.replace(tmp, path)

def aliases(config):
    out = {}
    for a in config["accounts"]:
        m = re.search(r"\((?:\.\.\.|\*\*\*)(\d{4})\)", a["name"])
        key = m.group(1) if m else re.sub(r"[^a-z]", "", a["name"].lower())
        out[key] = a["name"]
    return out

def cmd_window(_):
    rows, config = load(TXNS)["rows"], load(CONFIG)
    newest = max(r["date"] for r in rows if not r.get("missing"))
    start = (datetime.date.fromisoformat(newest) - datetime.timedelta(days=OVERLAP_DAYS)).isoformat()
    start = max(start, config.get("dataStart") or start)
    end = datetime.date.today().isoformat()
    feed = config.get("feed", {})
    print(f"book {os.path.basename(DATA)} ({config.get('book', {}).get('name', '?')}), feed {feed.get('kind', '?')}"
          + (f": {feed['note']}" if feed.get("note") else ""))
    print(f"start {start}\nend   {end}\nnewest row {newest}\n")
    print("account aliases:")
    for k, v in aliases(config).items(): print(f"  {k:10} {v}")
    known = sorted((r for r in rows if r["date"] >= start and r.get("externalId")), key=lambda r: r["date"])
    print(f"\nknown rows in window ({len(known)}): feed id, date, amount")
    for r in known: print(f"  {r['externalId']} {r['date']} {r['amount']:.2f}")

def cmd_build(a):
    rows, config = load(TXNS)["rows"], load(CONFIG)
    by_ext = {r["externalId"]: r for r in rows if r.get("externalId")}
    al, names = aliases(config), {x["name"] for x in config["accounts"]}
    out, errors, new_accounts = [], [], set()
    for n, line in enumerate(sys.stdin, 1):
        line = line.strip()
        if not line: continue
        parts = line.split("|", 6)
        if len(parts) == 1:
            r = by_ext.get(parts[0])
            if not r: errors.append(f"line {n}: id-only line for unknown id {parts[0]}"); continue
            out.append({"id": r["externalId"], "date": r["date"], "amount": r["amount"], "account": r["account"],
                        "merchant": r["merchant"], "category": r.get("feed", {}).get("category", "")})
            continue
        if len(parts) not in (6, 7): errors.append(f"line {n}: expected 1, 6 or 7 fields, got {len(parts)}"); continue
        fid, date, amount, acct, merchant, cat = parts[:6]
        acct = al.get(acct, acct)
        if acct not in names: new_accounts.add(acct)
        if not (a.start <= date <= a.end): errors.append(f"line {n}: {date} is outside {a.start}..{a.end}")
        out.append({"id": fid, "date": date, "amount": float(amount), "account": acct, "merchant": merchant, "category": cat,
                    "description": parts[6] if len(parts) == 7 else ""})
    if errors: sys.exit("\n".join(errors))
    if len({r["id"] for r in out}) != len(out): sys.exit("duplicate feed ids in input")
    path = a.out or os.path.join(DATA, f"snapshot-{a.end}.json")
    save(path, {"source": "api", "pulledAt": datetime.date.today().isoformat(), "start": a.start, "end": a.end, "rows": out})
    known = sum(1 for r in out if r["id"] in by_ext)
    print(f"{path}\n{len(out)} rows ({known} known, {len(out) - known} new)")
    for acct in sorted(new_accounts): print(f"warning: account not in config: {acct}")

def cmd_review(a):
    rows, ov, config = load(TXNS)["rows"], load(OVERLAY), load(CONFIG)
    short = {v: k for k, v in aliases(config).items()}
    cp = Counterparties(read_directory(DATA, config))
    def key(row):
        p = cp.find(row, ov.get(row["id"]))
        return ("id", p["id"]) if p else ("unresolved", row["merchant"].lower())
    todo = sorted(scoped_rows(rows, a), key=lambda r: (r["date"], r["merchant"]))
    todo_ids = {r["id"] for r in todo}
    provisional = {"Unknown", *config.get("importUncertainCategories", [])}
    hist = collections.defaultdict(collections.Counter)
    for r in rows:
        o = ov.get(r["id"], {})
        category = o.get("category")
        if r["id"] not in todo_ids and not r.get("missing") and not o.get("unsure") and category and category not in provisional:
            hist[key(r)][category] += 1
    counts = collections.Counter()
    for r in todo:
        o = ov.get(r["id"], {}); cat = o.get("category", ""); h = hist.get(key(r))
        if not h: mark, hs = "?", ""
        else:
            top = h.most_common(1)[0][0]
            mark = "=" if top == cat else "!"
            hs = "" if mark == "=" else "  hist: " + ", ".join(f"{c} {k}" for c, k in h.most_common(3))
        counts[mark] += 1
        chk = "  [check]" if re.search(r"\bcheck\b", f"{r['merchant']} {r.get('description', '')}", re.I) else ""
        miss = "  [missing]" if r.get("missing") else ""
        note = f"  ({o['notes']})" if o.get("notes") else ""
        p = cp.find(r, o); who = p["name"] if p else r["merchant"]
        about = f"  [{p['note']}]" if p and p.get("note") else ""
        consult = ", ".join(f"{person}: {state}" for person, state in o.get("consultations", {}).items())
        status = ("  [unsure]" if o.get("unsure") else "") + (f"  [{consult}]" if consult else "")
        if o.get("tags"):
            status += "  [" + ", ".join(o["tags"]) + "]"
        print(f"{mark} {r['id']} {r['date']} {r['amount']:>10.2f} {short.get(r['account'], r['account'])[:8]:8} "
              f"{who[:30]:30} {cat}{note}{hs}{about}{chk}{miss}{status} | {r['merchant']} | {r.get('description', '')} | {(p or {}).get('id', 'unresolved')}")
    print(f"\n{len(todo)} rows: {counts['=']} match history, {counts['!']} differ, {counts['?']} without category history")

def cmd_apply(a):
    rows, ov, config = load(TXNS)["rows"], load(OVERLAY), load(CONFIG)
    ids = {r["id"]: r for r in rows}; by_ext = {r["externalId"]: r["id"] for r in rows if r.get("externalId")}
    names = {c["name"] for c in config["categories"]}
    now = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    if a.ask and a.ask not in config.get("consultants", []):
        sys.exit(f"unknown consultant {a.ask!r}")
    if a.attention and "Review" not in config.get("followUpTags", config.get("tags", [])):
        sys.exit("Enable attention for the Review tag before using --attention.")
    review_only = a.mark is not None or a.ask or a.attention
    edits, errors = [], []
    for n, line in enumerate(sys.stdin, 1):
        line = line.rstrip("\n")
        if not line.strip(): continue
        parts = line.split("|")
        if len(parts) not in (2, 3) and not (len(parts) == 1 and review_only):
            errors.append(f"line {n}: expected id|category|note, or an ID with a review option"); continue
        key = parts[0].strip()
        cat = parts[1].strip() if len(parts) >= 2 else None
        note = parts[2].strip() if len(parts) == 3 else ""
        tid = key if key in ids else by_ext.get(key)
        if not tid: errors.append(f"line {n}: unknown id {key}")
        elif cat is not None and cat not in names: errors.append(f"line {n}: unknown category {cat!r}")
        elif len(note) > limits.NOTE: errors.append(f"line {n}: note is {len(note)} chars (cap {limits.NOTE})")
        else: edits.append((tid, cat, note))
    if errors: sys.exit("\n".join(errors) + "\nnothing written")
    changed = 0
    for tid, cat, note in edits:
        o = ov.setdefault(tid, {})
        before = dict(o)
        if cat is not None:
            o["category"] = cat
        if a.mark is not None:
            o["unsure"] = a.mark == "unsure"
        if a.attention and "Review" not in o.get("tags", []):
            o["tags"] = [*o.get("tags", []), "Review"]
        if a.ask:
            o["consultations"] = {**o.get("consultations", {}), a.ask: "open"}
        if note and note != o.get("notes"):
            o["notes"] = note
            if a.by == "claude": o["noteBy"] = "claude"
            else: o.pop("noteBy", None)
        if o != before: o["updatedAt"] = now; changed += 1
    save(OVERLAY, ov)
    print(f"{changed} of {len(edits)} rows changed")

def cmd_directory(a):
    records = read_directory(DATA, load(CONFIG))
    print(json.dumps({"base": digest(records), "records": records}, indent=2, ensure_ascii=False))


def scoped_rows(rows, a):
    if a.batch:
        batch = load(a.batch)
        ids = set(batch["ids"])
        if batch["book"] != os.path.basename(DATA) or ids - {r["id"] for r in rows}:
            sys.exit("batch does not belong to this book or contains unknown transactions")
        rows = [r for r in rows if r["id"] in ids]
    elif a.since:
        rows = [r for r in rows if r["date"] >= a.since]
    return rows


def cmd_coverage(a):
    rows = scoped_rows(load(TXNS)["rows"], a)
    overlay = load(OVERLAY)
    cp = Counterparties(read_directory(DATA, load(CONFIG)))
    unmatched = collections.defaultdict(list)
    for r in rows:
        if not cp.find(r, overlay.get(r["id"])):
            unmatched[r["merchant"]].append(r)
    for merchant, group in sorted(unmatched.items(), key=lambda item: -len(item[1])):
        print(f"{merchant} ({len(group)})")
        for r in group:
            print(f"  {r['id']} {r['date']} {r['amount']:.2f} {r.get('description', '')}")
    n = sum(map(len, unmatched.values()))
    print(f"{len(rows) - n}/{len(rows)} resolved, {n} unresolved")
    if n:
        sys.exit(1)


def main():
    p = books.add_arg(argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter))
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("window")
    b = sub.add_parser("build"); b.add_argument("--start", required=True); b.add_argument("--end", required=True); b.add_argument("--out")
    r = sub.add_parser("review")
    apply = sub.add_parser("apply")
    apply.add_argument("--by", choices=["claude", "user"], default="claude",
                       help="who supplied the notes: claude (own research) or user")
    confidence = apply.add_mutually_exclusive_group()
    apply.add_argument("--attention", action="store_true", help="add the Review tag")
    for mark in ("unsure", "good"):
        confidence.add_argument("--" + mark, dest="mark", action="store_const", const=mark)
    apply.add_argument("--ask", metavar="PERSON", help="open a consultation with this person")
    sub.add_parser("directory", help="print directory records and base revision")
    e = sub.add_parser("directory-edit", help="preview JSON {base, records: [complete upserts], assign: {rowId: id or null}} from stdin")
    e.add_argument("--apply", metavar="TOKEN", help="apply the previewed edit")
    c = sub.add_parser("coverage", help="list unresolved rows, exit 1 when any remain")
    for parser in (c, r):
        scope = parser.add_mutually_exclusive_group(required=parser is r)
        scope.add_argument("--since")
        scope.add_argument("--batch", help="batch file produced by import.py --batch-out")
    a = p.parse_args()
    global DATA, TXNS, OVERLAY, CONFIG
    DATA, TXNS, OVERLAY, CONFIG = books.paths(a.book)
    if a.cmd in ("apply", "directory-edit"):
        with books.write_lock(DATA):
            if a.cmd == "apply":
                cmd_apply(a)
            else:
                try:
                    directory_edits.edit(DATA, a.apply)
                except (TypeError, KeyError, ValueError) as exc:
                    sys.exit(str(exc))
    else:
        {"window": cmd_window, "build": cmd_build, "review": cmd_review,
         "directory": cmd_directory, "coverage": cmd_coverage}[a.cmd](a)

if __name__ == "__main__":
    main()
