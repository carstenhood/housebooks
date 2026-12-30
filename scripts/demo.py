"""A fictional family whose dates always reach today, so the demo opens on useful months."""

import json
import random
from datetime import date, timedelta

# By month, repeating every six: merchant, amount, answer and note
QUESTIONS = {
    0: ("Tap to pay", -28, "Eateries", "Check the receipt before categorizing."),
    2: ("Juniper & Co", -64.2, "Clothing", "Was this a gift?"),
    3: ("QZ*PMT 8841", -41.17, "Software subscriptions", "Probably a subscription. Ask before canceling."),
    4: ("Lakeview Rentals", -85, "Boat", "Probably the trailer rental."),
}
ASK = {"Tap to pay": "Dagny", "Juniper & Co": "Dagny", "Lakeview Rentals": "John"}


def example(end=None):
    """John and Dagny Galt, with Jack, Francie, a dog and an old boat. About $100,000 a year comes in."""
    today = date.today()
    end = end or today
    start = date(today.year - 2, 1, 1)
    rows = []
    bank, savings, card, app = "Everyday checking", "Rainy day savings", "Blue card", "Payment app"
    card_due = 0

    for n in range((end.year - start.year) * 12 + end.month):
        month = date(start.year + n // 12, n % 12 + 1, 1)
        vary = random.Random(month.isoformat())
        m = month.month
        prices = 1.03 ** (month.year - today.year)

        def add(day, merchant, amount, category, account=card, owner="Shared", spread=0, month=month, **extra):
            amount = round(amount * (prices * vary.uniform(1 - spread, 1 + spread) if spread else 1), 2)
            rows.append(dict(id=f"demo-{len(rows) + 1}", date=month.replace(day=day).isoformat(), merchant=merchant,
                             amount=amount, category=category, account=account, owner=owner,
                             description=merchant.upper(), **extra))
            return amount

        first = len(rows)

        # Income
        for day in (1, 15):
            add(day, "Motor Works", round(2180 * prices, 2), "Paychecks", bank, "John")
            add(day, "Taggart Rail", 1690, "Paychecks", bank, "Dagny", spread=0.04)
        if m == 3:
            add(20, "Motor Works", 5200, "Bonuses", bank, "John", spread=0.1)
        if m in (5, 9, 11, 12):
            add(22, "Blue Door Craft Fair", 390, "Business income", bank, "Dagny", spread=0.25)
        if m in (4, 10):
            add(9, "Wheel & Clay", -68, "Business expenses", owner="Dagny", spread=0.2)

        # Home
        add(2, "Harborlight Mortgage", -1790, "Mortgage", bank)
        add(3, "Willow Creek HOA", -45, "HOA", bank)
        add(6, "Hilltop Electric", -(165 if m in (1, 2, 7, 8, 12) else 105), "Utilities", bank, spread=0.12)
        add(8, "Cedar City Water", -78, "Utilities", bank, spread=0.1)
        add(9, "Pine Fiber", -65, "Internet", bank)
        if m == 2:
            add(11, "Harbor Mutual", -1740, "Home insurance", bank)
        if m in (1, 7):
            add(25, "Maple County Tax Office", -1650, "Property tax", bank)
        if m in (3, 6, 10):
            who, cost = {3: ("Handy Heron Repairs", -340), 6: ("Coolbreeze Air", -189), 10: ("Tall Oak Roofing", -875)}[m]
            add(17, who, cost, "Repairs & improvements", spread=0.15)
        if m == 2 and month.year % 2:
            add(20, "Tall Oak Plumbing", -1480, "Repairs & improvements", spread=0.05, notes="New water heater.")
        if m == 3 and not month.year % 2:
            add(21, "Sofa Barn", -940, "Home & houseware", spread=0.05, notes="New couch.")
        if m in (4, 5, 9):
            add(13, "Sprout Hardware", -58, "Repairs & improvements", spread=0.4)

        # Food
        for day in (4, 11, 18, 25):
            add(day, "Sunbeam Market", -205, "Groceries", spread=0.18)
        add(14, "Corner Pantry", -31, "Groceries", owner="Dagny", spread=0.4)
        if 5 <= m <= 10:
            add(12, "Saturday Farm Stand", -38, "Local food", spread=0.3)
        if m in (2, 6, 11):
            add(10, "Olive & Spice Co", -62, "Food & drink orders", spread=0.1)
        for day, place in ((5, "Moonrise Pizza"), (12, "Bramble Kitchen"), (20, "Tidepool Tacos"), (26, "Noodle Lantern")):
            add(day, place, -52, "Eateries", spread=0.3)
        for day, who in ((3, "John"), (10, "Dagny"), (17, "John"), (24, "Shared")):
            add(day, "Scoop Shop" if who == "Shared" else "Sidecar Coffee", -9.5, "Drinks & treats", owner=who, spread=0.4)
        if m % 2:
            add(21, "Copper Still", -41, "Bars & alcohol", spread=0.3)

        # Kids
        if m not in (6, 7, 8):
            add(3, "Acorn After School", -390, "Childcare", bank)
            add(16, "Maple County School Lunch", -48, "School", spread=0.1)
        if m in (6, 7):
            add(5, "Camp Firefly", -620, "Kids’ activities", bank, notes="One week for Jack and Francie.")
        if m == 8:
            add(14, "Pencil Box", -212, "School", notes="Backpacks and supplies.", spread=0.1)
        if m in (2, 8):
            add(19, "Cedar Youth Soccer", -170, "Kids’ activities", notes="Jack’s season.")
        add(7, "Little Fins Swim School", -84, "Kids’ activities", notes="Francie’s lessons.")
        if m % 3 == 0:
            add(19, "Payment app", -100, "Payment app transfer", bank)
            add(19, "From checking", 100, "Payment app transfer", app)
            add(20, "Jamie the Sitter", -78, "Childcare", app, spread=0.2)
        if m % 2 == 0:
            add(15, "Tin Robot Toys", -36, "Toys & gear", spread=0.4)
        if m in (5, 10):
            add(12, "Picture Day Studio", -44, "Other kids")

        # Vehicles
        add(5, "Riverbend Auto Loan", -389, "Car payment", bank)
        add(14, "Harbor Mutual", -168, "Car insurance", bank)
        for day, who in ((6, "John"), (15, "Dagny"), (22, "John"), (28, "Dagny")):
            add(day, "Corner Fuel", -39, "Gas stations", owner=who, spread=0.15)
        if m in (1, 5, 9):
            add(18, "Wrench & Co", -145 if m != 9 else -612, "Car maintenance", spread=0.1,
                **({"notes": "Four new tires."} if m == 9 else {}))
        add(4, "Lakeside Marina", -72, "Boat", bank)
        if 5 <= m <= 9:
            add(16, "Lakeside Marina Fuel", -64, "Boat", spread=0.25)
        if m in (4, 10):
            add(8, "Harbor Marine", -235, "Boat", spread=0.1, notes="Probably the spring tune-up." if m == 4 else "Winterizing.")
        if m == 4:
            add(23, "Spoke & Chain", -118, "Bicycle", spread=0.1)

        # Health
        if m % 2:
            add(9, "Willow Family Clinic", -110, "Medical", spread=0.5)
        if m in (3, 9):
            add(24, "Bright Smile Dental", -128, "Dentist", spread=0.1)
        add(22, "Copper Pharmacy", -19, "Pharmacies", spread=0.4)
        add(7, "Clearview Dental & Vision Plan", -38, "Health insurance", bank)
        if m in (1, 2, 3, 4, 10, 11):
            add(18, "Open Door Counseling", -90, "Coaching & counseling", owner="Dagny")
        if m in (5, 11):
            add(13, "Kneaded Bodywork", -85, "Massage & PT", owner="John")
        if m % 3 == 1:
            add(23, "Green Leaf Wellness", -34, "Health products", spread=0.3)
        add(2, "Calm Pond App", -12.99, "Health subscriptions", owner="Dagny")
        add(19, "Snip & Co", -62, "Personal care", spread=0.3)

        # Software and financial
        add(5, "Cloud Pantry", -9.99, "Software subscriptions")
        add(12, "Paperclip Office", -14.99, "Software subscriptions", owner="John")
        add(3, "Fern Mobile", -128, "Phone bill")
        add(10, "Lighthouse Life", -54, "Life & other insurance", bank)
        add(21, "Quill Student Loans", -240, "Student loans", bank, "Dagny")
        if m == 3:
            add(26, "TaxTurtle", -129, "Tax prep")
        if m == 4:
            add(19, "IRS refund", 1840, "Income tax", bank)
        if m == 8:
            add(11, "Maple County Registration", -148, "Government fees")
        if m == 6:
            add(2, "Blue card annual fee", -95, "Financial fees")
        add(28, "Rainy day interest", 14, "Interest income", savings, spread=0.15)

        # Shopping
        for day in (8, 21):
            add(day, "Amazon", -34, "Amazon" if day == 8 else "Home & houseware", spread=0.45)
        add(16, "Thread & Needle", -72 if m not in (8, 11) else -168, "Clothing", spread=0.3)
        add(23, "Tidy Corner", -48, "Home & houseware", spread=0.4)
        add(10, "Good Dog Supply", -64, "Pets", spread=0.15)
        if m in (4, 10):
            add(27, "Paws Animal Hospital", -172, "Pets", spread=0.1)
        if m in (1, 8, 11):
            add(20, "Pixel Harbor", -149, "Office & tech", spread=0.5)
        if m % 4 == 0:
            add(26, "Second Story Thrift", -27, "Other shopping", spread=0.3)
        if m == 1:
            add(14, "Tidy Corner", 32.4, "Home & houseware", notes="Returned a duplicate gift.")

        # Fun
        add(1, "Studio Loop", -58, "Fitness & sports")
        add(4, "Tunebird", -16.99, "Audio")
        add(11, "Lantern Video", -15.99, "Video")
        add(6, "Maple Gazette", -8, "Other media")
        add(17, "Bicycle Bell Books", -24, "Books & reading", spread=0.4)
        if m % 2 == 0:
            add(28, "Starlight Cinema", -46, "Cinema", spread=0.2)
            add(9, "Pin Drop Lanes", -39, "Other recreation", spread=0.3)
        if m in (2, 9, 12):
            add(14, "Lark Theater", -92, "Live shows", spread=0.2)
        if m in (6, 9):
            add(27, "Otters Ballpark", -118, "Sports events", spread=0.15)
        if m == 3:
            add(15, "Cedar City Zoo", -149, "Parks & outdoors", notes="Family membership.")
        if m in (5, 10):
            add(19, "Fern Gully State Park", -18, "Parks & outdoors")
        if m in (1, 7):
            add(22, "Clockwork Science Museum", -56, "Museums & sites", spread=0.1)
        if m in (4, 9):
            party = "Jack’s birthday" if m == 4 else "Francie’s birthday"
            add(26, "Bounce Barn", -265, "Hosting events", tags=[party], spread=0.1)
            add(25, "Moonrise Pizza", -88, "Hosting events", tags=[party], spread=0.1)

        # Trips
        if m == 7:
            trip = {"tags": ["Beach week"]}
            add(8, "Seashell Cottages", -1385, "Accommodations", **trip)
            add(1, "Trip Umbrella", -58, "Travel insurance", **trip)
            add(9, "The Boathouse", -94, "Eateries", spread=0.1, **trip)
            add(10, "Gull Point Grill", -76, "Eateries", spread=0.1, **trip)
            add(11, "Surf Shack Rentals", -110, "Other travel", **trip)
            add(12, "Gulf Causeway", -14, "Parking & tolls", **trip)
        if m == 11:
            trip = {"tags": ["Grandparents"]}
            add(2, "Blue Heron Air", -1090, "Flying", spread=0.08, **trip)
            add(24, "Airport Parking", -68, "Parking & tolls", **trip)
            add(25, "Zip Rides", -37, "Rides & rentals", spread=0.2, **trip)
        if m % 3 == 2:
            add(13, "City Center Garage", -14, "Parking & tolls", spread=0.2)
        if m in (3, 6):
            add(11, "Metro Day Pass", -24, "Public transit")

        # Giving and odds and ends
        add(19, "Maple Street Shelter", -60, "Donations")
        if m == 12:
            add(6, "Tin Robot Toys", -286, "Gifts", spread=0.1)
            add(13, "Paper Kite Goods", -215, "Gifts", spread=0.1)
            add(17, "Maple Post Office", -42, "Postage & shipping", spread=0.1)
        elif m % 2:
            add(24, "Paper Kite Goods", -42, "Gifts", spread=0.3)
        if m in (2, 6, 10):
            add(18, "Cash machine", -60, "Cash withdrawals", bank)
        if m == 5:
            add(20, "Neighborhood yard sale", 185, "Sold items", bank)
        if m == 12:
            add(27, "Grandma June", 250, "Gift income", bank)
        if m == 10:
            add(6, "Summit Inn", -312, "Reimbursable expenses", owner="John", notes="Work trip.")
            add(28, "Motor Works", 312, "Reimbursable expenses", bank, "John", notes="Paid back for the work trip.")

        # A few things to look into. Older ones have been answered.
        if m % 6 in QUESTIONS:
            who, amount, answer, note = QUESTIONS[m % 6]
            open_question = month.replace(day=12) > today - timedelta(days=150)
            add(12, who, amount, "Unknown" if open_question else answer, notes=note if open_question else "")
        if m == 11:
            add(26, "Parcel Mall", -68.3, "Home & houseware", notes="Kitchen shelf and a birthday book.")

        # Savings and card payments
        add(16, "To rainy day savings", -350, "Account transfer", bank)
        add(16, "From checking", 350, "Account transfer", savings)
        add(21, "Pinecone Funds", -450, "Retirement & college savings", bank)
        if m % 3 == 0:
            add(22, "Pinecone Funds", -200, "Investments", bank)
        if card_due:
            add(13, "Blue card payment", -card_due, "Credit card payment", bank)
            add(13, "Payment received", card_due, "Credit card payment")
        card_due = round(-sum(r["amount"] for r in rows[first:]
                              if r["account"] == card and r["category"] != "Credit card payment"), 2)
    rows = [r for r in rows if r["date"] <= end.isoformat()]
    return {"start": start.isoformat(), "end": end.isoformat(), "rows": rows}


def decorate(folder):
    def read(name):
        return json.loads((folder / name).read_text())

    def save(name, data):
        (folder / name).write_text(json.dumps(data, indent=2, ensure_ascii=False))

    config = read("config.json")
    config["book"] = {"name": "The Galts", "short": "Galts"}
    config["consultants"] = ["John", "Dagny"]
    for account in config["accounts"]:
        account["owner"] = "Shared"
    save("config.json", config)
    overlay = read("overlay.json")
    people = {}
    for t in read("transactions.json")["rows"]:
        name = t["merchant"]
        o = overlay[t["id"]]
        if o["notes"].startswith("Probably"):
            o["noteBy"] = "claude"
        if name == "Parcel Mall":
            o["splits"] = [
                {"category": "Home & houseware", "amount": -46.00},
                {"category": "Gifts", "amount": -22.30},
            ]
        if o["category"] == "Unknown":
            if name in ASK:
                o["consultations"] = {ASK[name]: "open"}
        else:
            people.setdefault(name, {"id": f"sample_{len(people)}", "name": name, "aliases": [name]})
    save("overlay.json", overlay)
    save("counterparties.json", list(people.values()))
