"""Book-local identities and exact matching rules shared by import, review and lint.

counterparties.json is a list. Matching ignores case, and only id, name and aliases are needed:
  {"id": "cp_<uuid>", "name": "Sunbeam Market", "aliases": ["SUNBEAM MKT #14"], "category": "Groceries", "note": "",
   "statements": ["exact statement text"], "statementPrefixes": ["SUNBEAM MKT"],
   "statementCategories": {"exact statement text in lowercase": "Gifts"}}
"""
import hashlib
import json
import os
import tempfile
from pathlib import Path

import limits


def legacy_records(config):
    records = []
    for old in config.get("counterparties", []):
        p = dict(old)
        aliases = [p["name"], *p.pop("match", [])]
        p["aliases"] = list(dict.fromkeys(aliases))
        p["id"] = "legacy_" + p["name"]
        records.append(p)
    return records


def read_directory(book, config):
    path = Path(book, "counterparties.json")
    if not path.exists() and "counterparties" in config:
        return legacy_records(config)
    return json.loads(path.read_text())


def write_json(path, value, indent=2):
    tmp = tempfile.NamedTemporaryFile(mode="w", dir=Path(path).parent, delete=False)
    try:
        with tmp:
            json.dump(value, tmp, indent=indent, ensure_ascii=False)
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


class Counterparties:
    def __init__(self, records):
        self.by_id = {}
        self.merchants = {}
        self.statements = {}
        prefixes = {}
        if not isinstance(records, list):
            raise ValueError("counterparties.json must contain an array")
        for p in records:
            if not isinstance(p, dict) or set(p) - {"id", "name", "aliases", "note", "statements",
                                                    "statementPrefixes", "category", "statementCategories"}:
                raise ValueError("invalid counterparty record or field")
            if not isinstance(p.get("note", ""), str) or not isinstance(p.get("statementCategories", {}), dict):
                raise ValueError("invalid note or statementCategories")
            for key in ("id", "name"):
                if not isinstance(p.get(key), str) or not p[key].strip():
                    raise ValueError(f"missing counterparty {key}")
            if p["id"] in self.by_id:
                raise ValueError(f"duplicate counterparty ID {p['id']}")
            self.by_id[p["id"]] = p
            if len(p.get("note", "")) > limits.TEXT:
                raise ValueError(f"counterparty note too long on {p['name']}")
            for key, index in (("aliases", self.merchants), ("statements", self.statements),
                               ("statementPrefixes", prefixes)):
                rules = p.get(key, [])
                if not isinstance(rules, list):
                    raise ValueError(f"{key} on {p['name']} must be a list")
                for rule in rules:
                    if not isinstance(rule, str) or not rule.strip():
                        raise ValueError(f"empty or invalid {key} rule on {p['name']}")
                    if index.setdefault(rule.lower(), p) is not p:
                        raise ValueError(f"conflicting {key} rule {rule!r}")
        self.prefixes = sorted(prefixes.items(), key=lambda entry: len(entry[0]), reverse=True)

    def find(self, row, overlay=None):
        override = (overlay or {}).get("counterpartyId")
        if override:
            return self.by_id.get(override)
        statement = row.get("description", "").lower()
        return (self.statements.get(statement)
                or next((p for prefix, p in self.prefixes if statement.startswith(prefix)), None)
                or self.merchants.get(row["merchant"].lower()))
