"""Build the public demo as a static site: python3 scripts/build_demo.py FOLDER"""

import json
import shutil
import sys
import tempfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]
import books
import server
import tag_edits
from demo import example
from housebooks import ingest


def build(site):
    # Include made-up transactions for the next two years. The page hides the ones that haven't happened yet.
    shutil.copytree(ROOT / "app", site)
    page = (site / "index.html").read_text()
    for old, new in (
        ('src="local-entry.js"', 'src="demo-entry.js"'),
        ("<title>HouseBooks</title>", "<title>HouseBooks demo</title>"),
        ("HouseBooks is a private tool for tracking household spending and reviewing transactions.",
         "Try HouseBooks, a spending dashboard that runs on your own computer, with a made-up household."),
        # The local app stays offline, so only the online demo loads its fonts.
        ('<link rel="stylesheet" href="styles.css">',
         '<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300..700&family=Lora:wght@500&display=swap" rel="stylesheet">\n'
         '<link rel="stylesheet" href="styles.css">'),
    ):
        assert old in page, old
        page = page.replace(old, new)
    (site / "index.html").write_text(page)
    with tempfile.TemporaryDirectory() as tmp:
        ingest(Path(tmp).resolve(), "demo", example(date(date.today().year + 2, 12, 31)), True, True)
        book = Path(tmp).resolve() / "demo"
        tag_edits.migrate_review_tag(book)
        (site / "data" / "demo").mkdir(parents=True)
        for name in ("transactions", "config", "counterparties", "overlay"):
            shutil.copyfile(book / (name + ".json"), site / "data" / "demo" / (name + ".json"))
        books.DATA_ROOT = str(book.parent)
        (site / "api").mkdir()
        (site / "api" / "books").write_text(json.dumps(server.book_list()))


if __name__ == "__main__":
    build(Path(sys.argv[1]))
