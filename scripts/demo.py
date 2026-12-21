"""A fictional household. Generate relative dates so the demo always opens on useful months."""

import json
from datetime import date, timedelta


def example():
    rows = []
    checking, card = "Everyday checking", "Blue card"
    month = date.today().replace(day=1)
    for i in range(15):
        month = (month - timedelta(days=1)).replace(day=1)

        def add(day, merchant, amount, category, account=card, owner="Shared", month=month, **extra):
            rows.append(
                dict(
                    id="demo-" + str(len(rows) + 1),
                    date=month.replace(day=day).isoformat(),
                    merchant=merchant,
                    amount=round(amount, 2),
                    category=category,
                    account=account,
                    owner=owner,
                    description=merchant.upper(),
                    **extra,
                )
            )

        add(1, "Paper Kite Studio", 3180, "Paychecks", checking, "Alex")
        add(2, "Grove Lane Apartments", -1820, "Rent", checking)
        add(4, "Sunbeam Market", -87.52 - i % 4 * 5.4, "Groceries")
        add(6, "Hilltop Electric", -72.45 - (i % 5) * 11.2, "Utilities", checking)
        add(7, "Sidecar Coffee", -14.65, "Drinks & treats", owner="Riley")
        add(9, "Pine Fiber", -55, "Internet", checking)
        add(10, "Bicycle Bell Books", -19.75 - i % 5, "Books & reading", owner="Alex")
        add(12, "Bramble Kitchen", -42.82 - i % 3 * 9, "Eateries")
        add(13, "Blue card payment", -630 - i * 3, "Credit card payment", checking)
        add(13, "Payment received", 630 + i * 3, "Credit card payment")
        add(15, "Cloudberry Design", 2330, "Paychecks", checking, "Riley")
        add(16, "Studio Loop", -32, "Fitness & sports")
        add(17, "Sunbeam Market", -111.08 - i % 7, "Groceries")
        add(18, "Metro Day Pass", -24, "Public transit", owner="Riley")
        add(21, "Pinecone Funds", -700, "Investments", checking)
        add(23, "Tidy Corner", -33.41 - i % 6, "Home & houseware")
        add(24, "Moonrise Pizza", -27.52 - i % 5, "Eateries")
        if i in (1, 9):
            add(4, "Juniper Inn", -385.50, "Accommodations", tags=["Lake weekend"])
            add(5, "The Boathouse", -63.22, "Travel meals", tags=["Lake weekend"])
        if i == 0:
            add(25, "Parcel Mall", -68.30, "Home & houseware", notes="Kitchen shelf and a birthday book.")
            add(26, "Tidy Corner", 12.15, "Home & houseware", notes="Returned a storage bin.")
            add(
                27,
                "Tap to pay",
                -28,
                "Unknown",
                checking,
                tags=["Review"],
                notes="Check the receipt before categorizing.",
            )
    return {"start": month.isoformat(), "end": date.today().isoformat(), "rows": rows}


def decorate(folder):
    def read(name):
        return json.loads((folder / name).read_text())

    def save(name, data):
        (folder / name).write_text(json.dumps(data, indent=2))

    config = read("config.json")
    config["consultants"] = ["Alex", "Riley"]
    save("config.json", config)
    overlay = read("overlay.json")
    people = {}
    for t in read("transactions.json")["rows"]:
        name = t["merchant"]
        o = overlay[t["id"]]
        if name == "Parcel Mall":
            o["splits"] = [
                {"category": "Home & houseware", "amount": -46.00},
                {"category": "Gifts", "amount": -22.30},
            ]
        if name == "Tap to pay":
            o["consultations"] = {"Riley": "open"}
        else:
            people.setdefault(name, {"id": f"sample_{len(people)}", "name": name, "aliases": [name]})
    save("overlay.json", overlay)
    save("counterparties.json", list(people.values()))
