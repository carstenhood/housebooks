#!/usr/bin/env python3
"""Check a book's notes, descriptions and references. Read-only.

Usage: python3 scripts/lint.py [--book <name>]      (every book when no book is given)

Problems (exit 1): text over a cap, references to categories or groups that don't exist.
To tidy (exit 0): categories without a description, untracked accounts without a note, text
naming a feed category the book doesn't use (often stale), notes that repeat the merchant,
category or statement, Claude's notes still marked "Probably", counterparties that match no rows.
"""
import argparse, collections, json, os, re, sys
import books, limits
from review import review_problems
from counterparties import Counterparties, read_directory

def walk(nodes):
    for n in nodes:
        if isinstance(n, str): yield None, n
        else:
            yield n, None
            for c in n.get("categories", []): yield None, c
            yield from walk(n.get("children", []))

def lint(book):
    d, txns, ovp, cfgp = books.paths(book)
    cfg, ov = json.load(open(cfgp)), json.load(open(ovp))
    rows = json.load(open(txns))["rows"]
    cats = {c["name"] for c in cfg.get("categories", [])}
    problems, tidy = [], collections.defaultdict(list)

    for w, t in limits.config_over(cfg): problems.append(f"{w}: {len(t)} chars (cap {limits.TEXT})")
    for rid, t in limits.overlay_over(ov): problems.append(f"note on {rid}: {len(t)} chars (cap {limits.NOTE})")

    # references
    nodes = list(walk(cfg.get("tree", [])))
    ids = {n["id"] for n, _ in nodes if n}
    for _, c in nodes:
        if c and c not in cats: problems.append(f"tree lists unknown category {c!r}")
    for k, p in cfg.get("presets", {}).items():
        for x in p.get("exclude", []):
            if x.startswith("cat:") and x[4:] not in cats: problems.append(f"preset {k} excludes unknown category {x[4:]!r}")
            elif not x.startswith("cat:") and x not in ids: problems.append(f"preset {k} excludes unknown group {x!r}")
    for a in cfg.get("accounts", []):
        if a.get("category") and a["category"] not in cats: problems.append(f"account {a['name']} links unknown category {a['category']!r}")
    rid_cat = {rid: r.get("category") for rid, r in ov.items()}
    used = collections.Counter(c for c in rid_cat.values() if c)
    for c, n in used.items():
        if c not in cats: problems.append(f"{n} rows use unknown category {c!r}")

    # text naming a feed category the book no longer has (e.g. a stale "Loan Payment")
    stale = {r["feed"]["category"] for r in rows if r["feed"].get("category")} - cats
    stale = {s for s in stale if s.lower() not in {c.lower() for c in cats}}
    pat = re.compile(r"\b(" + "|".join(re.escape(s) for s in sorted(stale, key=len, reverse=True)) + r")\b") if stale else None
    if pat:
        for w, t in limits.config_texts(cfg):
            m = pat.search(t)
            if m: tidy["text naming a feed category the book doesn't use"].append(f"{w}: {m.group(1)!r}")

    # tidy
    tidy["categories without a description"] = sorted(c["name"] for c in cfg.get("categories", []) if not c.get("description"))
    tidy["untracked accounts without a note"] = [a["name"] for a in cfg.get("accounts", []) if a.get("tracked") is False and not a.get("note")]
    by_id = {r["id"]: r for r in rows}
    for rid, o in ov.items():
        n = (o.get("notes") or "").strip(); r = by_id.get(rid)
        if not n or not r: continue
        if n.lower() in {r["merchant"].lower(), (o.get("category") or "").lower(), r.get("description", "").lower()}:
            tidy["notes that repeat the merchant, category or statement"].append(f"{r['date']} {r['merchant']}: {n}")
        if o.get("noteBy") == "claude" and n.lower().startswith("probably"):
            tidy["Claude's notes still marked Probably"].append(f"{r['date']} {r['merchant']}: {n}")
    records = read_directory(d, cfg)
    try:
        counterparties = Counterparties(records)
    except ValueError as exc:
        print(f"[{book}] {exc}")
        return False
    for rid, o in ov.items():
        problems.extend(f"{rid}: {issue}" for issue in review_problems(o, cfg.get("consultants", [])))
        if o.get("counterpartyId") and o["counterpartyId"] not in counterparties.by_id:
            problems.append(f"{rid} points to unknown counterparty {o['counterpartyId']}")
    matched = {(counterparties.find(r, ov.get(r["id"])) or {}).get("id") for r in rows}
    from decimal import Decimal
    for rid, item in ov.items():
        parts = item.get("splits")
        if not parts:
            continue
        try:
            amounts = [Decimal(str(part["amount"])) for part in parts]
            if (len(parts) < 2 or any(part["category"] not in cats for part in parts)
                or any(not v.is_finite() or v != v.quantize(Decimal("0.01")) for v in amounts)
                or sum(amounts) != Decimal(str(by_id[rid]["amount"]))):
                problems.append(f"{rid}: check split categories and amounts")
        except (ArithmeticError, KeyError, TypeError):
            problems.append(f"{rid}: invalid split")
    for tag in cfg.get("followUpTags", []):
        if tag not in cfg.get("tags", []):
            problems.append(f"follow-up uses unknown tag {tag!r}")
    for category in cfg.get("importUncertainCategories", []):
        if category not in cats:
            problems.append(f"import uncertainty uses unknown category {category!r}")
    for p in records:
        statement_categories = p.get("statementCategories", {})
        for category in [p.get("category"), *statement_categories.values()]:
            if category is not None and category not in cats:
                problems.append(f"counterparty {p['name']} uses unknown category {category!r}")
        for statement in statement_categories:
            if statement != statement.lower() or counterparties.statements.get(statement) != p:
                problems.append(f"counterparty {p['name']} needs an exact statement match for {statement!r}")
        if p["id"] not in matched:
            tidy["counterparties that match no rows"].append(p["name"])

    print(f"[{book}] {len(problems)} problems")
    for p in problems: print("  " + p)
    for k, v in tidy.items():
        if not v: continue
        shown = v if len(v) <= 12 else v[:12] + [f"… {len(v) - 12} more"]
        print(f"  {k} ({len(v)}): " + ("; ".join(shown) if len(", ".join(shown)) < 160 else "\n    " + "\n    ".join(shown)))
    return not problems

def main():
    a = books.add_arg(argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)).parse_args()
    ok = all([lint(b) for b in ([a.book] if a.book else books.books())])
    sys.exit(0 if ok else 1)

if __name__ == "__main__":
    main()
