# HouseBooks

A personal spending dashboard. If the user doesn't have a book yet, follow [SETUP.md](SETUP.md). Otherwise, start with their book's `NOTES.md`.

- Open the dashboard with `python3 housebooks.py serve`.
- Bring in new transactions with `python3 housebooks.py update FILE`, then reload the dashboard.
- Get the latest version of HouseBooks with `git pull`.

## Keep the books

- **Merchants:** Clean these up first. Combine the different names for one merchant and give it a usual category, so future transactions sort themselves. Skip the usual category for stores like Amazon or Target, where purchases vary.
- **Categories:** Categorize by what was bought, not where. Put refunds in the category of the original purchase.
- **Unclear ones:** Make your best guess, mark it Unsure and ask about them together. When the answer applies more widely, save it to the merchant or category so you don't have to ask again.
- **Checks:** Save images as `check 1234.jpg` in the book's `inputs/checks` and the next import attaches them. Read the payee and purpose from the image, and set the payee on that one transaction.
- **Changing categories:** Check with the user before making changes to the category schema. When you rename or split a category, update past transactions too.

## Where things go

Each book is a folder in `books/`, which Git ignores. Keep the user's data, scripts and preferences there so HouseBooks can be updated.

- `config.json` has the categories, hierarchy and accounts.
- `overlay.json` has the edits to each transaction. `transactions.json` is rewritten on import.
- `counterparties.json` has merchants and payees. The fields are in `scripts/counterparties.py`.
- `NOTES.md` has the user's preferences and anything else about the whole book.

In `scripts/`, `pull.py` reviews and categorizes transactions, and `lint.py` finds broken references after you rename or move categories.

## Notes

Transactions, merchants, categories, groups, accounts and the book can all have notes. Say each thing once, in the most specific place it applies. Rewrite notes as things change instead of adding to them.
