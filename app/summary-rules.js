export const DEFAULT_SUMMARY_PRESET = 'everything';

export function summaryPresets(book, config) {
  const { [DEFAULT_SUMMARY_PRESET]: baseline, ...alternates } = config.presets || {};
  const exclude = new Set(baseline?.exclude || []);
  return { [DEFAULT_SUMMARY_PRESET]: { name: 'Default', exclude: [...exclude] }, ...alternates };
}

export function summaryCategories(tree, excluded) {
  const categories = [];
  function visit(nodes, group, included) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        categories.push({ category: node, group: group ?? node, included: included && !excluded.has('cat:' + node) });
      } else {
        visit([...(node.categories || []), ...(node.children || [])], group ?? node.name, included && !excluded.has(node.id));
      }
    }
  }
  visit(tree, null, true);
  return categories;
}

export function cashFlowParts(row) {
  return row.splits?.length ? row.splits : [row];
}
