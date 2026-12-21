"""Translate Monarch's review tags into HouseBooks's two review fields."""

def convert_review_tags(row, *, reviewers=None, unsure_tags=frozenset({"unsure"})):
    """Keep outstanding requests open unless a consultation was recorded separately."""
    reviewers = reviewers or {}
    tags = row.get("tags", [])
    legacy = {tag.casefold() for tag in tags} & (reviewers.keys() | unsure_tags)
    if not legacy:
        return {}
    consultations = dict(row.get("consultations", {}))
    for tag in sorted(legacy & reviewers.keys()):
        consultations.setdefault(reviewers[tag], "open")
    patch = {"tags": [tag for tag in tags if tag.casefold() not in legacy]}
    if consultations:
        patch["consultations"] = consultations
    if legacy & unsure_tags:
        patch["unsure"] = row.get("unsure", True)
    return patch


def review_problems(row, consultants, *, other_reviewers=()):
    if "unsure" in row and type(row["unsure"]) is not bool:
        yield "unsure must be true or false"
    if "needsAttention" in row:
        yield "legacy attention mark needs to be migrated to the Review tag"
    consultations = row.get("consultations", {})
    if not isinstance(consultations, dict):
        yield "consultations must be an object"
        return
    for person, state in consultations.items():
        if (person not in consultants and person not in other_reviewers) or state not in ("open", "discussed"):
            yield f"invalid consultation for {person!r}: {state!r}"
