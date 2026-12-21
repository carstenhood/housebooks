---
name: pull
description: Set up a local HouseBooks book or refresh and categorize its Monarch transactions.
---

# Pull a household feed

Follow [AGENTS.md](../../../AGENTS.md) for permissions and categorization. Use [README.md](../../../README.md) for commands. Pause the local server before importing.

1. Use a complete Monarch CSV. If the user prefers a connected Monarch account, verify the household and fetch every page of the requested period. Check counts, exclude pending entries and preserve IDs, signed amounts, notes and statement details.
2. Use `python3 housebooks.py new FILE --book BOOK` once or `update` thereafter. Both accept CSV or a local JSON snapshot. Stop on mismatched accounts, incomplete data or errors. Keep private working files outside the software folder.
3. From the software root, run `python3 scripts/pull.py --book BOOK review --batch PATH` and `coverage --batch PATH`. Use the book’s `batch.json` for PATH. Check open questions even if no new rows arrived. Coverage lists unresolved payees.
4. Preview edits. For approved changes use `pull.py apply` with transaction IDs or edit a working copy of the overlay for splits. Keep a backup, check that the original has not changed, run `python3 scripts/lint.py --book BOOK` and verify saves. Group remaining questions.

For JSON, use an inclusive ISO date window and a complete list of posted rows. Start a new book with the agreed history. On refresh use `python3 scripts/pull.py --book BOOK window` for overlap. One example of the file format follows.

```json
{"start":"2026-01-01","end":"2026-01-31","rows":[{"id":"1001","date":"2026-01-10","amount":-24.5,"account":"Everyday","merchant":"Sunbeam Market","category":"Groceries","description":"SUNBEAM MARKET","notes":""}]}
```
