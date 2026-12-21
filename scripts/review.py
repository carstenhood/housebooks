"""Translate Monarch's review tags into HouseBooks's two review fields."""
LEGACY_REVIEWERS = {}
LEGACY_UNSURE = {"unsure"}
LEGACY_TAGS = LEGACY_REVIEWERS.keys() | LEGACY_UNSURE


def convert_review_tags(row):
    """Keep outstanding requests open unless a consultation was recorded separately."""
    tags = row.get("tags", [])
    legacy = {tag.casefold() for tag in tags} & LEGACY_TAGS
    if not legacy:
        return {}
    consultations = dict(row.get("consultations", {}))
    for tag in sorted(legacy & LEGACY_REVIEWERS.keys()):
        consultations.setdefault(LEGACY_REVIEWERS[tag], "open")
    patch = {"tags": [tag for tag in tags if tag.casefold() not in legacy]}
    if consultations:
        patch["consultations"] = consultations
    if legacy & LEGACY_UNSURE:
        patch["unsure"] = row.get("unsure", True)
    return patch


def review_problems(row, consultants):
    if "unsure" in row and type(row["unsure"]) is not bool:
        yield "unsure must be true or false"
    if "needsAttention" in row:
        yield "legacy attention mark needs to be migrated to the Review tag"
    consultations = row.get("consultations", {})
    if not isinstance(consultations, dict):
        yield "consultations must be an object"
        return
    for person, state in consultations.items():
        if (person not in consultants and person not in LEGACY_REVIEWERS.values()) or state not in ("open", "discussed"):
            yield f"invalid consultation for {person!r}: {state!r}"
