"""Tag directory edits for a local preview book. Caller holds the book write lock."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path


def replace_json(path, value, indent):
    stage = path.with_suffix('.tag-stage')
    with stage.open('w') as handle:
        json.dump(value, handle, ensure_ascii=False, indent=indent)
    os.replace(stage, path)


def finish_pending(directory):
    pending = directory / '.pending-tag-edit'
    if pending.exists():
        for name, value in json.loads(pending.read_text()).items():
            replace_json(directory / name, value, 2 if name == 'config.json' else 1)
        pending.unlink()


def migrate_review_tag(directory):
    """Seed Review once and transfer legacy manual marks under the book write lock."""
    cfg = json.loads((directory / 'config.json').read_text())
    if cfg.get('reviewTagMigrated'):
        return
    tags = cfg.get('tags', [])
    rules = cfg.get('followUpTags', tags)
    cfg.update(tags=list(dict.fromkeys([*tags, 'Review'])),
               followUpTags=list(dict.fromkeys([*rules, 'Review'])), reviewTagMigrated=True)
    changes = {'config.json': cfg}
    overlay_path = directory / 'overlay.json'
    overlay = json.loads(overlay_path.read_text()) if overlay_path.exists() else {}
    now = datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    for row in overlay.values():
        if 'needsAttention' in row:
            if row.pop('needsAttention') and 'Review' not in row.get('tags', []):
                row['tags'] = [*row.get('tags', []), 'Review']
            row['updatedAt'] = now
            changes['overlay.json'] = overlay
    replace_json(directory / '.pending-tag-edit', changes, 1)
    finish_pending(directory)


def edit(directory, request):
    directory = Path(directory)
    cfg = json.loads((directory / 'config.json').read_text())
    overlay = json.loads((directory / 'overlay.json').read_text())
    prior, revised = request['prior'], request['revised']
    tags = cfg.get('tags', [])
    rules = cfg.get('followUpTags', tags)
    descriptions = dict(cfg.get('tagDescriptions', {}))
    known = set(tags).union(*(row.get('tags', []) for row in overlay.values()))
    old = prior['name'] if prior is not None else None
    new = revised['name'] if revised is not None else None
    if not (old or new):
        raise ValueError('Choose a tag.')
    affected = [row for row in overlay.values() if old in row.get('tags', [])]
    if prior is not None and (old not in known or prior != dict(name=old, description=descriptions.get(old,''), attention=old in rules)):
        raise ValueError('This tag changed. Reload and try again.')
    if revised is None and len(affected) != request.get('expected_count'):
        raise ValueError('The transaction count changed. Reload before deleting.')
    if revised is not None:
        if not isinstance(new, str) or not new.strip() or new != new.strip() or not isinstance(revised.get('description'), str) or type(revised.get('attention')) is not bool:
            raise ValueError('Enter a tag name, description and attention setting.')
        if any(tag != old and tag.lower() == new.lower() for tag in known):
            raise ValueError('A tag with that name already exists.')
    cfg['tags'] = [t for t in tags if t != old]
    cfg['followUpTags'] = [t for t in rules if t != old]
    descriptions.pop(old, None)
    if new is not None:
        cfg['tags'].append(new)
        if revised['attention']:
            cfg['followUpTags'].append(new)
        if revised['description']:
            descriptions[new] = revised['description']
    cfg['tagDescriptions'] = descriptions
    changes = {'config.json': cfg}
    if old != new and affected:
        now = datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
        for row in affected:
            row['tags'] = [t for t in row['tags'] if t != old]
            if new is not None:
                row['tags'].append(new)
            row['updatedAt'] = now
        changes['overlay.json'] = overlay
    replace_json(directory / '.pending-tag-edit', changes, 1)
    finish_pending(directory)
