# Set up HouseBooks

Do this with the user. They may not be technical, so run things for them and explain as you go.

1. **Look around.** Put this folder somewhere they'll find again, since their books will live inside it. Offer to show them the fictional demo with `python3 housebooks.py demo`.
2. **Get their transactions.** Ask what would be easiest. For example, you could download CSVs from their banks with browser control, use an MCP connector for a service like Monarch Money, or set up the Plaid API. Write whatever scripts you need. Import with `python3 housebooks.py new FILE`. Run it with `--help` for the file format.
3. **Build their categories.** This matters most, so take your time. Each book starts with an example hierarchy. Look at how they actually spend, talk it through and reshape it until the summary is useful to them.
4. **Categorize and explore.** Set up the merchants, then categorize what you've already imported, since a merchant's usual category only applies to new transactions. Ask about the ones you can't place and open the dashboard. It hides the current month until they include it in View options.

Save how to get new transactions, and anything else worth remembering, in the book's `NOTES.md`. Then tell them how to come back: open this folder in their agent and just talk to it.
