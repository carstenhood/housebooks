export function createColumnLayout(storageKey, renamed = {}) {
  let saved = new Map();
  try {
    const items = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(items)) {
      for (const item of items) {
        if (typeof item?.key === 'string' && typeof item.on === 'boolean') saved.set(Object.hasOwn(renamed, item.key) ? renamed[item.key] : item.key, item.on);
      }
    }
  } catch {}

  return {
    entries(columns, reorder = true) {
      const byKey = new Map(columns.map(col => [col.key, col]));
      const keys = reorder ? new Set([...saved.keys(), ...byKey.keys()]) : byKey.keys();
      const entries = [];
      for (const key of keys) {
        const col = byKey.get(key);
        if (col) entries.push({ ...col, on: col.required || saved.get(key) !== false });
      }
      // Give a new column its intended neighbor in layouts saved before it existed.
      for (const col of columns) {
        if (!reorder || !col.defaultAfter || saved.has(col.key)) continue;
        const index = entries.findIndex(entry => entry.key === col.key);
        const [entry] = entries.splice(index, 1);
        entries.splice(entries.findIndex(other => other.key === col.defaultAfter) + 1, 0, entry);
      }
      if (entries.length && !entries.some(col => col.on)) entries[0].on = true;
      return entries;
    },
    save(entries) {
      // Keep preferences for columns that are temporarily unavailable, such as
      // Summary periods in another book or Aliases in the Counterparties directory.
      const updated = new Map(entries.map(({ key, on }) => [key, on]));
      for (const [key, on] of saved) if (!updated.has(key)) updated.set(key, on);
      saved = updated;
      try {
        localStorage.setItem(storageKey, JSON.stringify([...saved].map(([key, on]) => ({ key, on }))));
      } catch {}
    },
    reset() {
      saved.clear();
      try { localStorage.removeItem(storageKey); } catch {}
    },
  };
}
