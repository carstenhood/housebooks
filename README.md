# HouseBooks Local

Explore your spending, review transactions and organize a Monarch export on your computer. Run the commands below in this folder with Python 3.9+ on macOS, Linux or WSL. No installer, account or API key is needed for CSV imports.

## Try the fictional household

```sh
python3 housebooks.py demo
```

Open [HouseBooks](http://127.0.0.1:8765). Expand a year in Summary, click a number to see the purchases, then open Queue. Look for Parcel Mall in Transactions to see a split. Press Control-C to stop. The demo starts fresh each time.

## Start your own book

In Monarch, export **all transactions** as a CSV. Keep it outside the software folder. Open this folder in Codex or Claude Code and say something like:

> Set up HouseBooks from my Monarch CSV. Show me which categories fit, suggest changes for my household, and ask before changing my classifications.

Or run these two commands yourself, replacing the example path:

```sh
python3 housebooks.py new "$HOME/Downloads/transactions.csv"
python3 housebooks.py serve
```

Open the same link. Choose **View options** to include a partial month. If the port is taken, use `serve --port 8770` and open that port instead. Leave the terminal running while you work.

**Default** shows income less spending, excluding transfers and capital movements. **Regular living** isolates routine expenses. **Bank reconciliation** includes every movement. Check transfers against their other side and filter Transactions by **Unsure** for unfamiliar labels. Queue is for explicit follow-ups.

## Refresh or customize

Wait for any edits to save, close the tab and stop the server. Import a fresh **full** export with `python3 housebooks.py update "/path/to/export.csv"`, then run `serve` again. The importer stages changes and stops if previous rows disappear. Investigate missing rows before proceeding. You can use `--book another-name` with new or update for a separate household.

Your book lives in `~/.housebooks/books/home/`. The first import copies the starter structure into `config.json`. Customize that copy and its `categoryAliases`, then keep household rules in `NOTES.md`. Updates preserve those choices. Original labels stay visible in the transaction details. Your edits are stored separately in `overlay.json`.

To update the software, stop the server, get the latest code and run **serve** again. Share the GitHub link or a clean release ZIP.

## Privacy

HouseBooks stores books and backups as **unencrypted files**. Keep them outside the code folder. Back up your private folder securely. Refreshes save previous versions under `~/.housebooks/books/.backups/` until you remove them.

The dashboard runs offline. The local server has no login and serves every book in the storage folder. Stop it when you're done, especially on a shared computer. If you use an AI service, choose what financial information it can access.

GitHub issues are public. Use the fictional demo for examples, screenshots and logs. Keep real transactions, exports and chat transcripts private.

## License

[MIT](LICENSE)
