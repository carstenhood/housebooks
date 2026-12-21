export function diffOverlay(before, after, ids = new Set([...Object.keys(before), ...Object.keys(after)])) {
  const edits = Object.create(null);
  for (const id of ids) {
    const original = before[id] || {}, edited = after[id] || {};
    const base = {}, patch = {};
    for (const field of new Set([...Object.keys(original), ...Object.keys(edited)])) {
      if (field === 'updatedAt') continue;
      const a = original[field] ?? null, b = edited[field] ?? null;
      if (JSON.stringify(a) === JSON.stringify(b)) continue;
      base[field] = a;
      patch[field] = b;
    }
    if (Object.keys(patch).length) edits[id] = { base, patch };
  }
  return edits;
}
