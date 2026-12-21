import { cashFlowParts } from './summary-rules.js';

// Quote CSV fields and keep untrusted text from becoming a spreadsheet formula.
export function encodeCsv(rows) {
  return rows.map(row => row.map(value => {
    let field = String(value ?? '');
    if (typeof value === 'string' && /^(?:\s*[=+\-@＝＋－＠]|[\t\r\n])/.test(field)) field = "'" + field;
    return /[",\r\n]/.test(field) ? '"' + field.replace(/"/g, '""') + '"' : field;
  }).join(',')).join('\r\n') + '\r\n';
}

export function downloadCsv(filename, rows) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', encodeCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename + '.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function categoryCashFlow(rows, from, to) {
  const totals = new Map();
  for (const row of rows) {
    if (row.date < from || row.date > to) continue;
    for (const { category, amount } of cashFlowParts(row)) {
      if (!totals.has(category)) totals.set(category, { inCents: 0, outCents: 0 });
      const total = totals.get(category);
      const cents = Math.round(amount * 100);
      if (cents < 0) total.outCents -= cents;
      else total.inCents += cents;
    }
  }
  return totals;
}
