"""Preview and apply agent edits to a book's counterparty directory."""
import datetime
import json
import sys
from pathlib import Path

from counterparties import Counterparties, digest, read_directory, write_json


def edit(book, apply_token):
    root = Path(book)
    config = json.loads((root / "config.json").read_text())
    records = read_directory(book, config)
    before = Counterparties(records)
    patch = json.load(sys.stdin)
    if not isinstance(patch, dict) or set(patch) - {"base", "records", "assign"}:
        raise ValueError("expected {base, records, assign}")
    if patch.get("base") != digest(records):
        raise ValueError("directory changed: read directory again and rebase the edits")
    proposed = dict(before.by_id)
    updates = Counterparties(patch.get("records", []))
    proposed.update(updates.by_id)
    records = list(proposed.values())
    after = Counterparties(records)
    categories = {c["name"] for c in config["categories"]}
    for p in updates.by_id.values():
        defaults = p.get("statementCategories", {})
        if any(s != s.lower() or after.statements.get(s) != p for s in defaults):
            raise ValueError(f"statement category needs an exact rule on {p['name']}")
        if any(c not in categories for c in [*defaults.values(), *([p['category']] if 'category' in p else [])]):
            raise ValueError(f"unknown category on {p['name']}")
    overlay_path = root / "overlay.json"
    overlay = json.loads(overlay_path.read_text())
    rows = json.loads((root / "transactions.json").read_text())["rows"]
    assignments = patch.get("assign", {})
    if not isinstance(assignments, dict):
        raise ValueError("assign must be a transaction ID to counterparty ID mapping")
    if assignments.keys() - {r["id"] for r in rows}:
        raise ValueError("unknown transaction in assign")
    now = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    prior = {tid: overlay.get(tid, {}).get("counterpartyId") for tid in assignments}
    moved, edited = [], False
    for r in rows:
        tid = r["id"]
        o = overlay.get(tid, {})
        old = before.find(r, o)
        if tid in assignments:
            cid = assignments[tid]
            if cid is not None and cid not in after.by_id:
                raise ValueError(f"unknown counterparty {cid!r} for {tid}")
            if o.get("counterpartyId") != cid:
                o = overlay.setdefault(tid, {})
                if cid is None:
                    o.pop("counterpartyId", None)
                else:
                    o["counterpartyId"] = cid
                o["updatedAt"] = now
                edited = True
        new = after.find(r, o)
        pair = [(p or {}).get("id") for p in (old, new)]
        if pair[0] != pair[1]:
            moved.append([tid, *pair])
            if not apply_token:
                print(tid, r["merchant"], ":", (old or {}).get("name", "unresolved"), "->",
                      (new or {}).get("name", "unresolved"))
    token = digest([patch, moved, prior])
    if not apply_token:
        print(f"{len(moved)} transactions change identity\nPreview token: {token}")
        return
    if token != apply_token:
        raise ValueError("preview is stale: preview the edit again")
    if records != list(before.by_id.values()):
        write_json(root / "counterparties.json", records)
    if edited:
        write_json(overlay_path, overlay, indent=1)
    print(f"Saved. {len(moved)} transactions changed identity.")
