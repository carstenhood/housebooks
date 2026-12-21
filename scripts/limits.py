"""Length caps on the free text a book holds. Caps, not targets: most notes are a few words.

  transaction notes (overlay rows)                                   480
  category descriptions, group notes, account notes, counterparty notes  240

The server refuses a save that adds text over a cap. Text already over a cap is let through
unchanged so an old row can't block every later save; lint.py lists it.
"""
NOTE = 480
TEXT = 240

def config_texts(cfg):
    """(where, text) for every capped text field in a config."""
    for c in cfg.get("categories", []):
        yield f"category {c['name']}", c.get("description") or ""
    def walk(nodes):
        for n in nodes:
            if isinstance(n, dict):
                yield f"group {n.get('name') or n.get('id')}", n.get("notes") or ""
                yield from walk(n.get("children", []))
    yield from walk(cfg.get("tree", []))
    for a in cfg.get("accounts", []):
        yield f"account {a['name']}", a.get("note") or ""
    for p in cfg.get("counterparties", []):
        yield f"counterparty {p['name']}", p.get("note") or ""

def config_over(cfg):
    return [(w, t) for w, t in config_texts(cfg) if len(t) > TEXT]

def overlay_over(ov):
    return [(rid, r.get("notes") or "") for rid, r in ov.items() if len(r.get("notes") or "") > NOTE]

def new_violations(kind, disk, incoming):
    """Over-cap text in `incoming` that isn't already on disk, as readable lines."""
    if kind == "overlay":
        old = {rid: t for rid, t in overlay_over(disk or {})}
        return [f"note on {rid} is {len(t)} chars (cap {NOTE})" for rid, t in overlay_over(incoming) if old.get(rid) != t]
    old = {t for _, t in config_over(disk or {})}
    return [f"{w} is {len(t)} chars (cap {TEXT})" for w, t in config_over(incoming) if t not in old]
