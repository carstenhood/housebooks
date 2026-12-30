'use strict';
/* HouseBooks — spending books — transactions, summary, queue, accounts, counterparties. */
import { createColumnLayout } from './column-layout.js';
import { diffOverlay } from './overlay-edits.js';
import { resetColumnWidths, resizeHandle, setupColumnWidths } from './column-widths.js';
import { categoryCashFlow, downloadCsv } from './csv-export.js';
import { DEFAULT_SUMMARY_PRESET, summaryCategories, summaryPresets } from './summary-rules.js';

// ---------- state ----------
const DEFAULT_VIEW = 'summary';
const DEFAULT_SUMMARY_MODE = 'total';
const DEFAULT_F = () => ({ q: '', cpKey: '', cats: new Set(), accts: new Set(), owners: new Set(), status: new Set(), range: '90', from: '', to: '', missing: false, checks: '' });
const S = {
  txns: [], overlay: {}, config: {}, rows: [], rowIdx: new Map(), vis: [],
  book: null, books: [], view: DEFAULT_VIEW, f: DEFAULT_F(),
  sort: { key: 'date', dir: -1 }, groupBy: 'none', collapsed: new Set(), sel: new Set(), lastIdx: null, cur: null,
  // the queue's own rows in display order (vis, with the tag each sits under), selection, cursor and folded tags; see tbl()
  q: { f: { q: '', checks: '', owners: new Set(), accts: new Set() }, reason: '', clearedByBook: new Map(), vis: [], tags: [], sel: new Set(), cur: null, lastIdx: null, collapsed: new Set() },
  accountScope: 'all',
  sum: { mode: DEFAULT_SUMMARY_MODE, preset: null, presets: {}, curMonth: false, showEmpty: false, asc: false, showDesc: false, openYears: new Set(),
         excluded: new Set(), collapsed: null, sel: new Set(), custom: { from: '', to: '' } },
};
const RANGES = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['ytd', 'Year to date'], ['last-year', 'Last year'], ['ttm', 'Trailing 12 months'], ['all', 'All dates'], ['custom', 'Custom']];

// ---------- utils ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// number display preferences (per device): sign style, which direction is colored, palette
const PREF_DEFAULT = { sign: 'none', mark: 'neg', emph: 'both', palette: 'cb' };
let PREF = { ...PREF_DEFAULT };
try { PREF = { ...PREF_DEFAULT, ...JSON.parse(localStorage.getItem('numprefs') || '{}') }; } catch (e) {}
// mark the exceptional direction: negatives (default) or positives, in a table that is mostly spending
const signed = (n, txt) => {
  const hit = PREF.mark === 'pos' ? n > 0.004 : n < -0.004;
  if (!hit || PREF.sign === 'none') return txt;
  return PREF.sign === 'paren' ? `(${txt})` : (PREF.mark === 'pos' ? '+' : '-') + txt;
};
const fmt0 = n => signed(n, Math.round(Math.abs(n)).toLocaleString('en-US'));
const fmt2 = n => signed(n, Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
function applyPrefs() {
  const b = document.body.classList;
  for (const c of [...b]) if (/^(emph|pal|sign)-/.test(c)) b.remove(c);
  b.add(`emph-${PREF.emph}`, `pal-${PREF.palette}`, `sign-${PREF.sign}`);
}
const numCls = n => Math.round(n) === 0 ? 'zero' : n < 0 ? 'neg' : 'pos';
const shortAcct = a => a.replace(/\s*\([^)]*\)\s*$/, '');
// table form: drop the trailing number, an owner prefix ("C's ") and a trailing "Card" (the owner badge and digits say it)
const compactAcct = a => shortAcct(a).replace(/^\p{L}'s\s+/u, '').replace(/\s+card$/i, '');
const acctDigits = a => (a.match(/\((?:\.{3}|\*{3}|…)\s*(\w+)\)\s*$/) || [])[1] || '';
// owner badge color: the book's own --owner-<name> token if it has one, else a hue by position in the owner list (Shared stays gray)
const ownerColor = o => o === 'Shared' ? 'var(--owner-shared)' : `var(--owner-${o.toLowerCase().replace(/[^a-z0-9]+/g, '-')}, hsl(${[210, 330, 30, 150, 270][Math.max(0, S.config.owners.indexOf(o)) % 5]} 50% 55%))`;
const isoDate = d => d.toISOString().slice(0, 10);
const today = () => isoDate(new Date());
const thisMonth = () => today().slice(0, 7);
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return isoDate(d); };
const monthAdd = (ym, n) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthDiff = (a, b) => { const [ay, am] = a.split('-').map(Number), [by, bm] = b.split('-').map(Number); return (by - ay) * 12 + (bm - am); };
const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });
// Category glyph: a fixed-width span before the name in tables/lists; plain "🏐 Name" text inside <option>s.
const catIcon = c => S.catIcon?.[c] || '';
const catLabel = c => `<span class="ci">${catIcon(c)}</span>${esc(c)}`;
const catOpt = (c, sel) => `<option value="${esc(c)}" ${sel ? 'selected' : ''}>${catIcon(c)} ${esc(c)}</option>`;
// hover text from the book: category descriptions, group notes, counterparty and account notes (see bindTips)
const tipAttr = t => t ? `data-tip="${esc(t)}"` : '';
const setEq = (a, b) => a.size === b.size && [...a].every(x => b.has(x));
const SVG = {
  eye: '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.2A10.4 10.4 0 0112 5c6.5 0 10 7 10 7a17 17 0 01-3.2 4M6.2 6.2C3.5 8.2 2 12 2 12s3.5 7 10 7a10 10 0 004.2-.9"/></svg>',
  checkImage: '<svg viewBox="0 0 24 20" aria-hidden="true"><rect x="1.5" y="3" width="21" height="14" rx="1.5"/><rect x="15" y="6" width="4.5" height="3"/><path d="M5 8h6m-6 5h5m3.5 0h6"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  filter: '<svg viewBox="0 0 24 24"><path d="M3 5h18l-7 8v6l-4-2v-4z"/></svg>',
  rows: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
  expandAll: '<svg viewBox="0 0 24 24"><path d="M7 8l5-5 5 5M7 16l5 5 5-5"/></svg>',
  collapseAll: '<svg viewBox="0 0 24 24"><path d="M7 4l5 5 5-5M7 20l5-5 5 5"/></svg>',
  order: '<svg viewBox="0 0 24 24"><path d="M4 8h13M13 4l4 4-4 4M20 16H7M11 12l-4 4 4 4"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h5m5 0h8M3 17h10m5 0h3"/><circle cx="10.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/></svg>',
  download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>',
  columns: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="1"/><path d="M9 4v16M15 4v16"/></svg>',
  keyboard: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="19" height="12" rx="1.5"/><path d="M6 10h1M9.5 10h1M13 10h1M16.5 10h1M6 14h1M9.5 14h5M16.5 14h1"/></svg>',
  reset: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5"/></svg>',
  shared: '<svg viewBox="0 0 24 24"><circle cx="9" cy="12" r="5.5"/><circle cx="15" cy="12" r="5.5"/></svg>',
};
let saveTimer = null, saving = null, switchingBook = false, hosted = null;
let savedOverlay = {};
const dirtyRows = new Set();
const undoStack = [], redoStack = [];

// ---------- data ----------
async function load() {
  S.books = hosted ? await hosted.books() : await readJson('/api/books');
  const rank = b => b.sort_order ?? Infinity;
  S.books.sort((a, b) => (rank(a) === rank(b) ? byName(a.name, b.name) : rank(a) - rank(b)));
  const want = S.book || (hosted ? hosted.preferredBook() : sessionStorage.getItem('book'));
  S.book = S.books.some(b => b.id === want) ? want : S.books[0]?.id;
  if (!S.book) throw new Error(hosted ? 'This account has no book access yet.' : 'Create a book first. See README.md.');
  const { transactions: t, overlay: o, config: c, counterparties } =
    hosted ? await hosted.book(S.book) : await localBook(S.book);
  if (!hosted) sessionStorage.setItem('book', S.book);
  S.txns = t.rows; S.overlay = o; S.config = c;
  savedOverlay = structuredClone(o);
  const book = S.books.find(b => b.id === S.book), label = book.short || book.name || S.book;
  hosted?.onBook(S.book, label, S.books);
  $('#book').innerHTML = `${esc(label)}<span class="caret">▾</span>`;
  // untracked accounts (tracked: false) are listed for reference only; the feed has no rows for them
  S.feedAccts = c.accounts.filter(a => a.tracked !== false);
  S.acctOwner = Object.fromEntries(S.feedAccts.map(a => [a.name, a.owner]));
  S.catNames = c.categories.map(x => x.name).sort(byName);
  S.catIcon = Object.fromEntries(c.categories.map(x => [x.name, x.icon || '']));
  S.catDesc = Object.fromEntries(c.categories.map(x => [x.name, x.description || '']));
  const directory = counterparties ?? c.counterparties?.map(p => ({
    ...p, id: 'legacy_' + p.name, aliases: [p.name, ...(p.match || [])]
  }));
  if (!directory) throw new Error('Missing counterparty directory');
  S.cpById = new Map(directory.map(p => [p.id, p]));
  S.cpOf = new Map();
  S.cpByStatement = new Map();
  S.cpByStatementPrefix = [];
  for (const p of directory) {
    for (const n of (p.aliases || [])) S.cpOf.set(n.toLowerCase(), p);
    for (const statement of p.statements || []) S.cpByStatement.set(statement.toLowerCase(), p);
    for (const prefix of p.statementPrefixes || []) S.cpByStatementPrefix.push([prefix.toLowerCase(), p]);
  }
  S.cpByStatementPrefix.sort((a, b) => b[0].length - a[0].length);
  S.txnById = new Map(t.rows.map(x => [x.id, x]));
  S.rows = t.rows.map(merge);
  S.rowIdx = new Map(S.rows.map((r, i) => [r.id, i]));
  S.tagNames = [...new Set([...(c.tags || []), ...S.rows.flatMap(r => r.tags)])];
  S.consultants = [...new Set([...(c.consultants || []), ...S.rows.flatMap(r => Object.keys(r.consultations))])];
  S.followUpTags = new Set(c.followUpTags ?? c.tags ?? []);
  normalizeStatusFilter();
  S.sum.presets = (hosted?.summaryPresets ?? summaryPresets)(S.book, c);
  applyPreset(S.sum.preset); updateQueueBadge();
}
async function readJson(url, optional = false) {
  const response = await fetch(url);
  if (optional && response.status === 404) return null;
  if (!response.ok) throw new Error('Could not load ' + url);
  return response.json();
}

async function localBook(id) {
  const files = ['transactions', 'overlay', 'config', 'counterparties'];
  const data = await Promise.all(files.map(name => readJson(`/data/${id}/${name}.json`, name === 'counterparties')));
  return Object.fromEntries(files.map((name, index) => [name, data[index]]));
}

// Selections, cursor and caches are per book; filters and view carry over.
async function switchBook(id) {
  if (switchingBook || id === S.book || !S.books.some(b => b.id === id)) return;
  switchingBook = true;
  const previousBook = S.book;
  try {
    if (tagDescriptionSaves.size) await Promise.all(tagDescriptionSaves);
    if (!await flushEdits()) return;
    $('#toast').hidden = true;
    S.f.cpKey = '';
    closeDetail();
    S.book = id; S.sel.clear(); S.sum.sel.clear(); S.collapsed.clear(); S.cur = null; S.lastIdx = null;
    S.q.sel.clear(); S.q.cur = null; S.q.lastIdx = null;
    S.q.reason = ''; S.q.f.owners.clear(); S.q.f.accts.clear();
    S.catMonth = null; S.acctHue = null; S.sumCtx = null; S.sum.collapsed = null; S.sum.preset = null;
    for (const k of ['cats', 'accts', 'owners']) S.f[k].clear();
    closeMenus(); setStatus('Loading…');
    await load(); undoStack.length = redoStack.length = 0; setStatus('');
    renderTxnControls(); renderSumControls(); setView(S.view); renderView();
  } catch (error) {
    S.book = previousBook;
    setStatus(error.message, true);
  } finally {
    switchingBook = false;
  }
}
function bookMenu() {
  if ($('#book-dd .dd-menu')) return closeMenus();
  closeMenus();
  const menu = document.createElement('div'); menu.className = 'dd-menu book-menu';
  menu.innerHTML = `<div class="grp">Books</div>` + S.books.map(b => `<label><input type="radio" name="book" value="${esc(b.id)}" ${b.id === S.book ? 'checked' : ''}>
    <span>${esc(b.name)}<small>${esc(b.short)}</small></span>
    <small class="book-queue">${b.queue_count == null ? '' : b.queue_count.toLocaleString() + ' in queue'}</small></label>`).join('');
  menu.onchange = e => switchBook(e.target.value);
  $('#book-dd').appendChild(menu);
}
const renderView = () => ({ summary: renderSummary, queue: renderQueue, accounts: renderAccounts, tags: renderTags, cps: renderCps }[S.view] || renderTxnTable)();
// A resolved payee can replace the feed name, so classify checks from the original fields.
const CHECK_TEXT = /\bcheck(?:\s+(?:no\.?|number|adjustment))?[\s:#-]*\d+\b|^\s*check\s*$|\(\s*check\s*\)\s*$/i;
function merge(t) {
  const o = S.overlay[t.id] || {}, statement = (t.description || '').toLowerCase();
  const cp = o.counterpartyId ? S.cpById.get(o.counterpartyId) : S.cpByStatement.get(statement)
    || S.cpByStatementPrefix.find(([prefix]) => statement.startsWith(prefix))?.[1]
    || S.cpOf.get(t.merchant.toLowerCase());
  // merchant is the counterparty's display name; feedMerchant keeps what the feed called it
  return { ...t, cpKey: cp ? 'id:' + cp.id : 'feed:' + t.merchant.toLowerCase(), merchant: cp?.name || t.merchant, feedMerchant: t.merchant, cpNote: cp?.note || '',
    category: o.category || t.feed?.category || 'Unknown', notes: o.notes || '', noteBy: o.noteBy || '', tags: o.tags || [], unsure: !!o.unsure, consultations: o.consultations || {},
    owner: o.owner || S.acctOwner[t.account] || '', checkImage: o.checkImage || null, splits: o.splits || null,
    isCheck: Boolean(o.checkImage) || CHECK_TEXT.test(t.description || '') || CHECK_TEXT.test(t.merchant),
    effectiveMonth: o.effectiveMonth || null, spread: o.spread || null, month: t.date.slice(0, 7), year: t.date.slice(0, 4) };
}
function setOverlay(ids, patch, label) {
  if (switchingBook) return;
  const rows = Array.isArray(ids) ? ids : [ids];
  const after = {};
  for (const id of rows) {
    const fields = typeof patch === 'function' ? patch(S.rows[S.rowIdx.get(id)]) : patch;
    after[id] = { ...S.overlay[id], ...fields };
  }
  const changes = diffOverlay(S.overlay, after, rows);
  const changedIds = Object.keys(changes);
  if (!changedIds.length) return;
  const fields = Object.keys(changes[changedIds[0]].patch);
  const fieldName = { category: 'Category', unsure: 'Uncertainty', tags: 'Tags', consultations: 'Tags', notes: 'Note', noteBy: 'Note' };
  const subject = changedIds.length === 1 ? S.rows[S.rowIdx.get(changedIds[0])].merchant : changedIds.length + ' transactions';
  const entry = { changes: structuredClone(changes), label: label || (fieldName[fields[0]] || 'Transaction edit') + ' · ' + subject };
  applyOverlayChanges(entry, 'patch');
  undoStack.push(entry);
  if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0;
  showHistoryToast(entry.label, false);
}

function applyOverlayChanges(entry, side) {
  const timestamp = new Date().toISOString();
  for (const [id, change] of Object.entries(entry.changes)) {
    const overlay = S.overlay[id] ||= {};
    for (const [field, value] of Object.entries(change[side])) {
      if (value === null) delete overlay[field];
      else overlay[field] = structuredClone(value);
    }
    overlay.updatedAt = timestamp;
    dirtyRows.add(id);
    const index = S.rowIdx.get(id);
    const before = S.rows[index];
    S.rows[index] = merge(S.txnById.get(id));
    trackQueueExit(before, S.rows[index]);
  }
  S.catMonth = null;
  if (detail) renderDetail();
  updateQueueBadge();
  setStatus('Unsaved'); clearTimeout(saveTimer); saveTimer = setTimeout(saveOverlay, 700);
}

function replayEdit(redo) {
  if (switchingBook) return;
  const entry = (redo ? redoStack : undoStack).pop();
  if (!entry) return;
  closeMenus();
  applyOverlayChanges(entry, redo ? 'patch' : 'base');
  (redo ? undoStack : redoStack).push(entry);
  renderView();
  showHistoryToast((redo ? 'Redid' : 'Undid') + ' · ' + entry.label, !redo);
}
async function flushEdits() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (saving && !await saving) return false;
  return dirtyRows.size ? saveOverlay() : true;
}
function saveOverlay() {
  saveTimer = null;
  if (saving) return saving;
  if (!dirtyRows.size) return Promise.resolve(true);
  const snapshot = Object.fromEntries([...dirtyRows].map(id => [id, structuredClone(S.overlay[id])]));
  dirtyRows.clear();
  setStatus('Saving…');
  $('#retry-save').hidden = true;
  saving = (async () => {
    try {
      const edits = diffOverlay(savedOverlay, snapshot, Object.keys(snapshot));
      if (Object.keys(edits).length) await (hosted ? hosted.save(S.book, edits) : saveLocal(edits));
      Object.assign(savedOverlay, snapshot);
      setStatus(dirtyRows.size ? 'Unsaved' : 'Saved');
      setTimeout(() => { if ($('#status').textContent === 'Saved') setStatus(''); }, 2000);
      return true;
    } catch (error) {
      for (const id of Object.keys(snapshot)) dirtyRows.add(id);
      setStatus('Save failed: ' + error.message, true);
      $('#retry-save').hidden = error.cause?.code === '40001';
      return false;
    }
  })().then(ok => {
    saving = null;
    if (ok && dirtyRows.size && saveTimer === null) saveTimer = setTimeout(saveOverlay, 700);
    return ok;
  });
  return saving;
}
async function saveLocal(edits) {
  const r = await fetch(`/api/${S.book}/overlay`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(edits)
  });
  if (r.ok) return;
  const message = (await r.json().catch(() => ({}))).error || r.statusText;
  throw new Error(message, { cause: { code: r.status === 409 ? '40001' : '' } });
}
function setStatus(t, err) { const el = $('#status'); el.textContent = t; el.classList.toggle('err', !!err); }

// ---------- hash state ----------
const defaultOpenYears = () => new Set([today().slice(0, 4)]);
// Keep only the active tab in browser history. Searches and details stay in memory.
function writeHash() {
  if (hosted) return hosted.links.write(S, detail, today().slice(0, 4));
  const view = VIEWS.includes(S.view) ? S.view : DEFAULT_VIEW;
  const hash = '#view=' + view;
  if (location.hash !== hash || location.search) {
    history.replaceState(null, '', location.pathname + hash);
  }
}

function readHash() {
  S.sum.openYears = defaultOpenYears();
  if (hosted) {
    detail = hosted.links.read(S, RANGES, COLS);
    return;
  }
  const view = new URLSearchParams(location.hash.slice(1)).get('view');
  S.view = VIEWS.includes(view) ? view : DEFAULT_VIEW;
  writeHash();
}

function normalizeStatusFilter() {
  const statuses = new Set(FILTERS.status.opts());
  S.f.status = new Set([...S.f.status].map(status => statuses.has(status) ? status : `tag:${status}`).filter(status => statuses.has(status)));
}

// ---------- transactions: filtering ----------
function rangeDates(f = S.f) {
  const y = today().slice(0, 4);
  switch (f.range) {
    case '30': return { from: daysAgo(30), to: '' };
    case '90': return { from: daysAgo(90), to: '' };
    case 'ytd': return { from: `${y}-01-01`, to: today() };
    case 'last-year': return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    case 'ttm': return { from: monthAdd(thisMonth(), -12) + today().slice(7), to: '' };
    case 'custom': return { from: f.from, to: f.to };
    default: return { from: '', to: '' };
  }
}
function transactionMatcher(f) {
  const q = f.q.trim().toLowerCase(), amount = parseFloat(q.replace(/[$,]/g, ''));
  return r => {
    if (f.checks && !r.isCheck) return false;
    if (f.owners.size && !f.owners.has(r.owner)) return false;
    if (f.accts.size && !f.accts.has(r.account)) return false;
    if (!q) return true;
    return [r.merchant, r.feedMerchant, r.description, r.notes, r.category].some(value => value?.toLowerCase().includes(q))
      || (!isNaN(amount) && (Math.abs(Math.abs(r.amount) - Math.abs(amount)) < 0.005 || String(Math.abs(r.amount)).startsWith(String(Math.abs(amount)))));
  };
}
function visibleRows() {
  const f = S.f, matches = transactionMatcher(f), { from, to } = rangeDates();
  const statuses = [...f.status];
  let rows = S.rows.filter(r => {
    if (f.cpKey && f.cpKey !== r.cpKey) return false;
    if (f.cats.size && !f.cats.has(r.category)) return false;
    if (statuses.length && !statuses.some(status => rowStatuses(r).includes(status))) return false;
    if (from && r.date < from) return false;
    if (to && r.date > to) return false;
    if (f.missing && !r.missing) return false;
    return matches(r);
  });
  return sortRows(rows);
}
// the table's sort, shared by the transactions table and the queue
function sortRows(rows) {
  const { key, dir } = S.sort;
  return rows.sort((a, b) => {
    let x = a[key], y = b[key];
    if (key === 'checkImage') { x = Boolean(x); y = Boolean(y); }
    if (key === 'tags') { x = followUpLabels(a).join(','); y = followUpLabels(b).join(','); }
    if (typeof x === 'string') { const c = x.localeCompare(y, undefined, { sensitivity: 'base' }); return c ? c * dir : (a.date < b.date ? 1 : -1); }
    if (typeof x === 'boolean') { x = +x; y = +y; }
    return (x - y) * dir || (a.date < b.date ? 1 : -1);
  });
}
const cpLabel = key => key.startsWith('id:') ? S.cpById.get(key.slice(3))?.name || key.slice(3) : key.slice(5);
const groupKey = r => S.groupBy === 'merchant' ? r.cpKey : S.groupBy === 'month' ? r.month : S.groupBy === 'year' ? r.year : r[S.groupBy];
const activeFilterCount = (f = S.f) => Number(Boolean(f.checks)) + Number(Boolean(f.cpKey)) + (f.cats?.size || 0) + f.accts.size + f.owners.size + (f.status?.size || 0);

// ---------- transactions: toolbar ----------
const COLS = [
  { key: 'unsure', label: 'Uncertain', heading: '?', chk: true }, { key: 'date', label: 'Date' }, { key: 'merchant', label: 'Counterparty' },
  { key: 'checkImage', label: 'Check', defaultAfter: 'merchant' },
  { key: 'owner', label: 'Owner' }, { key: 'account', label: 'Account' }, { key: 'category', label: 'Category' },
  { key: 'amount', label: 'Amount', num: true }, { key: 'tags', label: 'Tags' }, { key: 'notes', label: 'Notes' },
];
const columnLayouts = {
  ledger: createColumnLayout('txncols2', { reviewed: 'unsure' }),
  accounts: createColumnLayout('daybook-account-columns'),
  cps: createColumnLayout('daybook-counterparty-columns'),
  summary: createColumnLayout('daybook-summary-columns'),
};
let ledgerColumns = columnLayouts.ledger.entries(COLS).filter(c => c.on);
const visibleCols = () => ledgerColumns;
// account kind drives the color dot: payment · bank · investment · loan (from config, else guessed from the name)
function acctType(name) {
  const a = S.config.accounts.find(x => x.name === name);
  if (a?.type) return a.type;
  const n = name.toLowerCase();
  if (/card|credit|amex|visa|mastercard|venmo|paypal|cash app|zelle/.test(n)) return 'payment';
  if (/loan|mortgage|heloc/.test(n)) return 'loan';
  if (/invest|brokerage|401|\bira\b|roth|schwab|fidelity|vanguard/.test(n)) return 'investment';
  return 'bank';
}
// each kind owns a slice of the hue wheel; accounts of that kind are spread evenly across it
// four account kinds tile the hue wheel in order:
//   payment (cards, Venmo, PayPal) red→yellow-green · bank (checking, savings, HSA) yellow-green→blue
//   investment (brokerage, IRA, 401k) blue→purple · loan (mortgage, HELOC) purple→red
const HUE_RANGE = { payment: [5, 70], bank: [80, 215], investment: [222, 285], loan: [292, 352] };
function acctHue(name) {
  if (!S.acctHue) {
    S.acctHue = {};
    const byType = {};
    for (const a of S.feedAccts) (byType[acctType(a.name)] ||= []).push(a.name);
    for (const [t, names] of Object.entries(byType)) {
      const [h0, h1] = HUE_RANGE[t] || [0, 360]; names.sort(byName);
      names.forEach((n, i) => { S.acctHue[n] = names.length === 1 ? (h0 + h1) / 2 : h0 + (h1 - h0) * i / (names.length - 1); });
    }
  }
  return S.acctHue[name] ?? 0;
}
const CELL = {
  date: r => `<td class="muted date">${r.date}${r.missing ? ' <span class="miss">missing</span>' : ''}</td>`,
  merchant: r => {
    const unresolved = r.cpKey.startsWith('feed:');
    const description = r.description && r.description !== r.merchant
      ? `<span class="desc">${esc(r.description)}</span>` : '';
    return `<td class="merch" ${tipAttr(r.cpNote || r.description)}><div class="mw"><span class="txn-name">${esc(r.merchant)}</span>${unresolved ? ' <small class="muted">Unresolved</small>' : ''}${description}</div></td>`;
  },
  checkImage: r => `<td class="check-image">${r.checkImage ? `<button type="button" class="ck" aria-label="View check image" data-tip="View check image">${SVG.checkImage}</button>` : ''}</td>`,
  unsure: r => {
    const label = r.unsure ? 'Clear uncertainty' : 'Mark uncertain';
    return `<td class="chk"><button type="button" class="confidence" aria-label="Uncertain category" aria-pressed="${r.unsure}" title="${label}"><span aria-hidden="true">?</span></button></td>`;
  },
  category: r => `<td class="cat" ${tipAttr(S.catDesc[r.category])}>${catLabel(r.category)}${r.splits ? `<span class="muted"> · split ${r.splits.length}</span>` : ''}</td>`,
  account: r => { const d = acctDigits(r.account); return `<td class="acct" title="${esc(r.account)}"><span class="aw"><span class="an">${esc(compactAcct(r.account))}</span>${d ? `<span class="ad">${esc(d)}</span>` : ''}</span></td>`; },
  owner: r => `<td class="owner"><span class="badge" style="background:${ownerColor(r.owner)}" title="${esc(r.owner)}">${r.owner === 'Shared' ? SVG.shared : esc(r.owner.slice(0, 1))}</span></td>`,
  amount: r => `<td class="num ${numCls(r.amount)}">${fmt2(r.amount)}</td>`,
  tags: r => `<td class="tags"><button type="button" class="follow-up" aria-label="Edit tags for ${esc(r.merchant)}" title="${esc(followUpLabels(r).join(' · ') || 'Edit tags')}">${followUpLabels(r).map(tagChip).join('') || '<span class="muted">·</span>'}</button></td>`,
  // Claude's own notes read quieter than the household's; editing one makes it the household's
  notes: r => `<td class="notes ${r.noteBy === 'claude' ? 'by-claude' : ''}" ${tipAttr(r.notes && (r.noteBy === 'claude' ? `${r.notes} — Claude` : r.notes))}><div class="nw">${esc(r.notes) || '<span class="muted">·</span>'}</div></td>`,
};
const tagChip = t => `<span class="tag">${esc(t)}</span>`;
const consultationLabel = (person, state) => state === 'open' ? `Discuss with ${person} !` : `Discussed with ${person}`;
const followUpLabels = r => [...Object.entries(r.consultations).map(([person, state]) => consultationLabel(person, state)), ...r.tags.map(tag => S.followUpTags.has(tag) ? tag + ' !' : tag)];
const rowStatuses = r => [
  ...(queueKeys(r).length ? ['attention'] : []),
  r.unsure ? 'unsure' : 'good',
  ...Object.entries(r.consultations).map(([person, state]) => `${state}:${person}`),
  ...r.tags.map(tag => `tag:${tag}`),
];
function reviewStatusLabel(status) {
  if (status === 'attention') return 'Needs attention';
  if (status === 'unsure') return 'Uncertain';
  if (status === 'good') return 'Certain';
  const [state, ...name] = status.split(':');
  return state === 'tag' ? name.join(':') : consultationLabel(name.join(':'), state);
}

// a label cell spanning the columns before Amount, the amount, then the rest (for group and total rows);
// The details button follows all data columns and any Queue action.
function spanRow(cls, attrs, label, amount, extra = 0) {
  const cols = visibleCols(), i = cols.findIndex(c => c.key === 'amount'), rest = cols.length - i + extra;
  if (i < 0) return `<tr class="${cls}" ${attrs}><td class="chk"></td><td colspan="${cols.length + extra + 1}">${label}</td></tr>`;
  return `<tr class="${cls}" ${attrs}><td class="chk"></td>${i ? `<td colspan="${i}">${label}</td>` : ''}<td class="num ${numCls(amount)}">${fmt2(amount)}${i ? '' : ` <span class="muted">${label}</span>`}</td>${rest ? `<td colspan="${rest}"></td>` : ''}</tr>`;
}
// the head both tables share: select-all, the visible columns (click to sort), then any extra column cells
function theadHtml(allSel, extra = '') {
  return `<thead><tr><th class="chk"><input type="checkbox" class="selall" ${allSel ? 'checked' : ''}></th>
    ${visibleCols().map(c => `<th data-k="${c.key}" class="${c.num ? 'num' : ''} ${c.chk ? 'chk' : ''}">${c.heading ? `<span title="${esc(c.label)}" aria-label="${esc(c.label)}">${c.heading}</span>` : c.label}${S.sort.key === c.key ? `<span class="dir">${S.sort.dir < 0 ? '▼' : '▲'}</span>` : ''}${resizeHandle(c.key, c.label)}</th>`).join('')}${extra}<th class="row-details" aria-label="Transaction details"></th></tr></thead>`;
}
const FILTERS = {
  status: { label: 'Status', opts: () => ['attention', 'unsure', 'good', ...S.consultants.flatMap(p => [`open:${p}`, `discussed:${p}`]),
    ...S.tagNames.map(t => `tag:${t}`)], fmt: reviewStatusLabel, sub: 2 },
  owners: { label: 'Owner',    opts: () => S.config.owners },
  accts:  { label: 'Account',  opts: () => S.feedAccts.map(a => a.name), fmt: shortAcct },
  cats:   { label: 'Category', opts: () => S.catNames, search: true },
};
const filtersButton = '<span class="dd"><button type="button" class="btn" data-filters aria-expanded="false"></button></span>';
function updateFiltersButton(host, count) {
  const button = $('[data-filters]', host);
  button.innerHTML = `${SVG.filter} Filters ${count ? `<span class="badge">${count}</span>` : ''}`;
  button.classList.toggle('on', count > 0);
}
function renderTxnControls() {
  const f = S.f;
  $('#txn-controls').innerHTML = `
    <span class="dd" id="range-dd"><button class="btn" id="range-btn" title="Date range"></button></span>
    <span class="count" id="txn-count"></span>
    <div class="toolbar-end">${toolbarSearch('q', 'Search transactions', f.q)}
    ${filtersButton}
    <span class="sep"></span>
    <span class="group-controls"><select id="group" title="Group by">
      ${['none', 'category', 'merchant', 'account', 'owner', 'month', 'year'].map(g => `<option value="${g}" ${S.groupBy === g ? 'selected' : ''}>${g === 'none' ? 'Group by' : 'By ' + (g === 'merchant' ? 'counterparty' : g)}</option>`).join('')}
    </select>
      <button type="button" class="btn quiet" id="group-toggle" hidden></button>
    </span>
    ${keyboardButton}${columnsButton()}${exportButton()}</div>`;
  $('#q').addEventListener('input', e => { S.f.q = e.target.value; renderTxnTable(); });
  $('#range-btn').addEventListener('click', () => $('#range-dd .dd-menu') ? closeMenus() : openRangeMenu());
  $('#group').addEventListener('change', e => { S.groupBy = e.target.value; S.collapsed.clear(); renderTxnTable(); });
  $('#group-toggle').onclick = e => {
    S.collapsed = e.currentTarget.dataset.action === 'collapse' ? new Set(S.vis.map(groupKey)) : new Set();
    renderTxnTable();
  };
  updateTxnControls();
}
const columnsButton = () => `<span class="dd"><button type="button" class="btn quiet" data-columns aria-label="Columns" title="Columns" aria-expanded="false">${SVG.columns}</button></span>`;
const exportButton = (menu = false) => `<span class="dd"><button type="button" class="btn quiet" data-export aria-label="Export CSV" title="Export CSV" ${menu ? 'aria-expanded="false"' : ''}>${SVG.download}</button></span>`;
const keyboardButton = `<button type="button" class="btn quiet" data-keys title="Keyboard shortcuts" aria-label="Keyboard shortcuts">${SVG.keyboard}</button>`;
function toolbarSearch(id, label, value) {
  return `<input type="search" class="toolbar-search" id="${id}" aria-label="${label}" placeholder="${label}" value="${esc(value)}">`;
}
function openColsMenu(button) {
  closeMenus();
  const scope = S.view === 'txns' || S.view === 'queue' ? 'ledger' : S.view;
  const layout = columnLayouts[scope], reorder = scope !== 'summary';
  const columns = {
    ledger: () => COLS, accounts: () => ACCOUNT_COLS, cps: cpColumns, summary: summaryColumns,
  }[scope]();
  const sort = scope === 'ledger' ? S.sort : scope === 'cps' ? S.cp.sort : null;
  const menu = document.createElement('div'); menu.className = 'dd-menu cols-menu';
  let entries, dragKey;
  const draw = (focusKey, control) => {
    entries = layout.entries(columns, reorder);
    const visibleCount = entries.filter(c => c.on).length;
    const sorted = entries.find(c => c.key === sort?.key && !c.on);
    const scroll = menu.scrollTop;
    menu.innerHTML = `<div class="grp">${reorder ? 'Columns' : 'Periods'}</div>`
      + entries.map((c, index) => {
        const label = esc(c.label);
        const handle = reorder ? '<span class="grip" draggable="true" title="Drag to reorder" aria-hidden="true">⋮⋮</span>' : '';
        const moves = reorder ? [-1, 1].map(step => {
          const direction = step < 0 ? 'up' : 'down';
          return `<button type="button" class="btn quiet colmove" data-move="${step}" aria-label="Move ${label} ${direction}" title="Move ${direction}" ${entries[index + step] ? '' : 'disabled'}>${step < 0 ? '↑' : '↓'}</button>`;
        }).join('') : '';
        const locked = c.required || c.unavailable || (c.on && visibleCount === 1);
        const hint = c.unavailable ? '<small>Directory only</small>' : '';
        return `<div class="colrow" data-key="${esc(c.key)}">${handle}<label><input type="checkbox" ${c.on ? 'checked' : ''} ${locked ? 'disabled' : ''}><span>${label}${hint}</span></label>${moves}</div>`;
      }).join('')
      + (sorted ? `<div class="cols-sort muted" role="status">Sorted by ${esc(sorted.label)} ${sort.dir < 0 ? '↓' : '↑'}</div>` : '')
      + (scope === 'ledger' ? `<div class="sub"><label><input type="checkbox" data-density ${document.body.classList.contains('dense') ? '' : 'checked'}><span>Statement descriptions<small>Raw bank text under each merchant</small></span></label></div>` : '')
      + '<div class="row"><button type="button" class="btn" data-reset-layout>Reset layout</button></div>';
    menu.scrollTop = scroll;
    if (focusKey) {
      const row = $(`.colrow[data-key="${CSS.escape(focusKey)}"]`, menu);
      ($(control + ':enabled', row) || $('button:enabled, input:enabled', row) || $('[data-reset-layout]', menu)).focus({ preventScroll: true });
    }
  };
  function update() {
    if (scope === 'ledger') ledgerColumns = layout.entries(COLS).filter(c => c.on);
    renderView();
  }
  function move(key, target, after, control) {
    if (target.key === key) return;
    const from = entries.findIndex(c => c.key === key);
    const [item] = entries.splice(from, 1);
    entries.splice(entries.indexOf(target) + Number(after), 0, item);
    layout.save(entries);
    draw(control ? key : null, control);
    update();
  }
  button.parentElement.append(menu);
  button.setAttribute('aria-expanded', 'true');
  draw();
  const bounds = menu.getBoundingClientRect();
  menu.style.left = Math.min(0, innerWidth - bounds.right - 8) + 'px';
  menu.style.setProperty('--cols-top', bounds.top + 'px');
  menu.addEventListener('change', e => {
    if (e.target.type !== 'checkbox') return;
    if (e.target.dataset.density !== undefined) { document.body.classList.toggle('dense', !e.target.checked); localStorage.setItem('dense', e.target.checked ? '0' : '1'); return; }
    const c = entries.find(x => x.key === e.target.closest('.colrow').dataset.key);
    c.on = e.target.checked;
    layout.save(entries);
    draw(c.key, 'input');
    update();
  });
  menu.addEventListener('click', e => {
    if (e.target.closest('[data-reset-layout]')) {
      layout.reset();
      resetColumnWidths(scope);
      draw();
      $('[data-reset-layout]', menu).focus({ preventScroll: true });
      update();
      return;
    }
    const button = e.target.closest('[data-move]');
    if (!button) return;
    const key = button.closest('.colrow').dataset.key, step = Number(button.dataset.move);
    const target = entries[entries.findIndex(c => c.key === key) + step];
    move(key, target, step > 0, `button[data-move="${step}"]`);
  });
  const clearDrag = () => {
    dragKey = null;
    $$('.colrow', menu).forEach(row => row.classList.remove('dragging', 'over-top', 'over-bottom'));
  };
  menu.addEventListener('dragstart', e => {
    const grip = e.target.closest('.grip'); if (!grip) return;
    const row = grip.closest('.colrow');
    dragKey = row.dataset.key;
    e.dataTransfer.setData('text/plain', dragKey);
    e.dataTransfer.effectAllowed = 'move';
    row.classList.add('dragging');
  });
  menu.addEventListener('dragover', e => {
    const row = e.target.closest('.colrow'); if (!row || !dragKey) return;
    e.preventDefault();
    $$('.colrow', menu).forEach(r => r.classList.remove('over-top', 'over-bottom'));
    const r = row.getBoundingClientRect();
    if (row.dataset.key !== dragKey) row.classList.add(e.clientY < r.top + r.height / 2 ? 'over-top' : 'over-bottom');
  });
  menu.addEventListener('drop', e => {
    const row = e.target.closest('.colrow'); if (!row || !dragKey) return; e.preventDefault();
    const key = dragKey, after = row.classList.contains('over-bottom');
    clearDrag();
    move(key, entries.find(c => c.key === row.dataset.key), after);
  });
  menu.addEventListener('dragend', clearDrag);
}
const fmtDate = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
function rangeLabel(f = S.f) {
  if (f.range !== 'custom') return RANGES.find(r => r[0] === f.range)[1];
  return `${fmtDate(f.from) || '…'} – ${fmtDate(f.to) || 'today'}`;
}
function openRangeMenu(f = S.f, host = $('#range-dd'), redraw = renderTxnTable) {
  closeMenus();
  const menu = document.createElement('div'); menu.className = 'dd-menu range-menu';
  // custom inputs start prefilled with the dates the current preset resolves to
  const eff = rangeDates(f), from = eff.from || S.config.dataStart || S.rows[S.rows.length - 1]?.date || '', to = eff.to || today();
  menu.innerHTML = `${RANGES.filter(([v]) => v !== 'custom').map(([v, l]) => `<label class="opt ${f.range === v ? 'on' : ''}" data-v="${v}">${l}</label>`).join('')}
    <div class="sub"><div class="grp">Custom</div>
      <div class="dates"><input type="date" id="from" value="${esc(from)}" title="From"><span class="muted">to</span><input type="date" id="to" value="${esc(to)}" title="To"></div></div>`;
  menu.addEventListener('click', e => { const o = e.target.closest('.opt'); if (!o) return; f.range = o.dataset.v; redraw(); closeMenus(); });
  menu.addEventListener('change', e => {
    if (e.target.id !== 'from' && e.target.id !== 'to') return;
    f.range = 'custom'; f.from = $('#from', menu).value; f.to = $('#to', menu).value; redraw();
  });
  host.appendChild(menu);
  menu.style.left = Math.min(0, innerWidth - menu.getBoundingClientRect().right - 8) + 'px';
}
function updateTxnControls() {
  const n = activeFilterCount(), f = S.f;
  $('#range-btn').textContent = rangeLabel();
  $('#range-btn').classList.toggle('on', f.range !== '90');
  updateFiltersButton($('#txn-controls'), n);
  const toggle = $('#group-toggle');
  toggle.hidden = S.groupBy === 'none' || !S.vis.length;
  if (!toggle.hidden) {
    const allOpen = S.vis.every(row => !S.collapsed.has(groupKey(row)));
    toggle.dataset.action = allOpen ? 'collapse' : 'expand';
    toggle.title = allOpen ? 'Collapse all groups' : 'Expand all groups';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.innerHTML = allOpen ? SVG.collapseAll : SVG.expandAll;
  }
  $('#txn-count').textContent = countLabel(S.vis.length, 'transaction');
  renderFilterChips($('#txn-chips'), f);
}
function countLabel(n, noun, plural = noun + 's') {
  return `${n.toLocaleString()} ${n === 1 ? noun : plural}`;
}
function renderFilterChips(el, f) {
  const chips = [];
  const add = (label, key, value) => chips.push(`<button type="button" class="chip on" data-clear="${key}" ${value === undefined ? '' : `data-v="${esc(value)}"`} aria-label="Remove ${esc(label)} filter">${esc(label)} ${SVG.x}</button>`);
  if (f.checks) add('Checks only', 'checks');
  if (f.cpKey) add(cpLabel(f.cpKey), 'cpKey');
  for (const k in FILTERS) {
    if (!f[k]?.size) continue;
    const { label, fmt } = FILTERS[k], vals = [...f[k]];
    if (vals.length > 3) add(label + ' · ' + vals.length, k);
    else for (const v of vals) add(fmt ? fmt(v) : v, k, v);
  }
  el.hidden = !chips.length || (f === S.q.f ? S.view !== 'queue' : S.view !== 'txns');
  el.innerHTML = chips.length ? chips.join('') + '<button class="btn quiet" data-clear-all>Clear all</button>' : '';
  measureChrome();
}
function openFilterPanel(button) {
  closeMenus();
  const panel = document.createElement('div'); panel.className = 'panel';
  const queue = S.view === 'queue', f = queue ? S.q.f : S.f;
  const checks = `<label><input type="checkbox" data-check-filter ${f.checks ? 'checked' : ''}>Checks only</label>`;
  button.after(panel);
  button.setAttribute('aria-expanded', 'true');
  panel.classList.toggle('queue-filters', queue);
  const open = new Set(), tree = queue ? [] : buildTree();
  const col = (k, q = '') => {
    const { label, opts, fmt, search, sub } = FILTERS[k], set = f[k];
    let list;
    if (k === 'cats') list = catTree(tree, q, open, set);
    else {
      const shown = opts().filter(o => !q || o.toLowerCase().includes(q.toLowerCase()));
      const item = o => `<label><input type="checkbox" data-k="${k}" value="${esc(o)}" ${set.has(o) ? 'checked' : ''}>${esc((fmt || (x => x))(o))}</label>`;
      const main = sub ? shown.slice(0, sub) : shown, rest = sub ? shown.slice(sub) : [];
      list = main.map(item).join('') + (rest.length ? `<div class="sub">${rest.map(item).join('')}</div>` : '');
    }
    return `<div class="col" data-col="${k}"><h4>${label}</h4>
      ${search ? `<input type="search" placeholder="Filter" value="${esc(q)}" data-search="${k}"><div class="row"><button class="btn" data-all="${k}">All shown</button><button class="btn" data-none="${k}">None</button></div>` : ''}
      <div class="list ${k === 'cats' ? 'tree' : ''}">${list}</div></div>`;
  };
  const redraw = (k, focus) => {
    const q = panel.querySelector(`[data-search="${k}"]`)?.value || '';
    panel.querySelector(`[data-col="${k}"]`).outerHTML = col(k, q);
    for (const g of $$('input[data-g]', panel)) { const st = g.dataset.state; g.indeterminate = st === 'some'; }
    if (focus) { const inp = panel.querySelector(`[data-search="${k}"]`); inp.focus(); inp.setSelectionRange(q.length, q.length); }
  };
  const stack = `<div class="filter-stack">${checks}${col('owners')}${col('accts')}</div>`;
  panel.innerHTML = queue ? stack : col('status') + stack + col('cats');
  for (const g of $$('input[data-g]', panel)) g.indeterminate = g.dataset.state === 'some';
  panel.addEventListener('change', e => {
    const cb = e.target; if (cb.type !== 'checkbox') return;
    if (cb.matches('[data-check-filter]')) f.checks = cb.checked ? 'only' : '';
    else if (cb.dataset.g) { const cats = treeCats(findNode(tree, cb.dataset.g)); cats.forEach(c => cb.checked ? f.cats.add(c) : f.cats.delete(c)); redraw('cats'); }
    else { cb.checked ? f[cb.dataset.k].add(cb.value) : f[cb.dataset.k].delete(cb.value); if (cb.dataset.k === 'cats') redraw('cats'); }
    renderView();
  });
  panel.addEventListener('input', e => { const k = e.target.dataset.search; if (k) redraw(k, true); });
  panel.addEventListener('click', e => {
    const tri = e.target.closest('[data-tri-g]'); if (tri) { const id = tri.dataset.triG; open.has(id) ? open.delete(id) : open.add(id); return redraw('cats'); }
    const k = e.target.dataset.all || e.target.dataset.none; if (!k) return;
    const shown = $$(`[data-col="${k}"] input[type=checkbox][data-k]`, panel).map(i => i.value);
    e.target.dataset.all ? shown.forEach(v => S.f[k].add(v)) : S.f[k].clear();
    redraw(k); renderTxnTable();
  });
  placePanel(panel);
}
// a group's children can mix subgroups and category names, in display order; its own categories come first
const subGroups = n => (n.children || []).filter(x => typeof x !== 'string');
// the tree itself is a list like a group's children: groups and bare categories, in display order
const groupsOf = ns => ns.filter(x => typeof x !== 'string');
const ownCats = n => [...(n.categories || []), ...(n.children || []).filter(x => typeof x === 'string')];
function findNode(ns, id) { for (const n of groupsOf(ns)) { if (n.id === id) return n; const f = findNode(subGroups(n), id); if (f) return f; } return null; }
function treeCats(n) { const out = []; (function w(x) { ownCats(x).forEach(c => out.push(c)); subGroups(x).forEach(w); })(n); return out; }
function catTree(tree, q, open, set) {
  const ql = q.toLowerCase(), match = c => !ql || c.toLowerCase().includes(ql);
  let html = '';
  const catLine = (c, depth) => match(c) ? `<label style="padding-left:${depth * 14 + 22}px" ${tipAttr(S.catDesc[c])}><input type="checkbox" data-k="cats" value="${esc(c)}" ${set.has(c) ? 'checked' : ''}>${catLabel(c)}</label>` : '';
  const walk = (ns, depth) => {
    for (const n of ns) {
      if (typeof n === 'string') { html += catLine(n, depth); continue; }
      const cats = treeCats(n).filter(match); if (!cats.length) continue;
      const sel = cats.filter(c => set.has(c)).length, state = sel === 0 ? 'none' : sel === cats.length ? 'all' : 'some';
      const isOpen = ql || open.has(n.id);
      html += `<div class="g" style="padding-left:${depth * 14}px"><span class="tri" data-tri-g="${n.id}">${isOpen ? '▾' : '▸'}</span>
        <label><input type="checkbox" data-g="${n.id}" data-state="${state}" ${state === 'all' ? 'checked' : ''}>${esc(n.name)}<span class="n">${cats.length}</span></label></div>`;
      if (isOpen) {
        for (const c of n.categories || []) html += catLine(c, depth);
        for (const x of n.children || []) if (typeof x === 'string') html += catLine(x, depth); else walk([x], depth + 1);
      }
    }
  };
  walk(tree, 0);
  return html || '<div class="muted" style="padding:4px">No matches</div>';
}
function placePanel(panel) {
  const r = panel.previousElementSibling.getBoundingClientRect(), top = r.bottom + 6;
  document.documentElement.style.setProperty('--panel-top', top + 'px');
  panel.style.top = top + 'px';
  panel.style.left = Math.max(12, Math.min(r.left, innerWidth - panel.offsetWidth - 12)) + 'px';
}
function closeMenus() {
  $('#opts[aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
  $('[data-filters][aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
  $('[data-columns][aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
  $('[data-export][aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
  $$('.panel, .dd-menu').forEach(m => m.remove());
  $('#profile-menu').hidden = true;
  $('#profile').setAttribute('aria-expanded', 'false');
  $('#pop').hidden = true;
  $('#pop').onchange = null;
  $('#pop').onclick = null;
}

// ---------- transactions: table ----------
function renderTxnTable() {
  const prevId = S.cur !== null && S.vis[S.cur] ? S.vis[S.cur].id : null;
  const rows = S.vis = visibleRows();
  const curIdx = prevId ? rows.findIndex(r => r.id === prevId) : -1; S.cur = curIdx >= 0 ? curIdx : null;
  const total = rows.reduce((s, r) => s + r.amount, 0);
  // the table's rows in order: a number is a row index (drawn on demand), a string is a group row
  const items = [];
  if (S.groupBy === 'none') {
    rows.forEach((r, i) => items.push(i));
  } else {
    const groups = new Map();
    rows.forEach((r, i) => { const k = groupKey(r); if (!groups.has(k)) groups.set(k, { rows: [], sum: 0 }); const g = groups.get(k); g.rows.push([r, i]); g.sum += r.amount; });
    const keys = [...groups.keys()].sort((a, b) => S.groupBy === 'month' || S.groupBy === 'year' ? (a < b ? 1 : -1) : Math.abs(groups.get(b).sum) - Math.abs(groups.get(a).sum));
    for (const k of keys) {
      const g = groups.get(k), open = !S.collapsed.has(k);
      items.push(spanRow('grp', `data-g="${esc(k)}"`, `<span class="tri">${open ? '▾' : '▸'}</span>${S.groupBy === 'category' ? catLabel(k) : esc(S.groupBy === 'merchant' ? cpLabel(k) : k || '—')}<span class="n">${g.rows.length}</span>`, g.sum));
      if (open) g.rows.forEach(([, i]) => items.push(i));
    }
  }
  // scrolled down: keep at least as many rows drawn as before, so a redraw (a selection, an edit) doesn't jump the page
  const keep = window.scrollY > 0 && S.txnDraw ? S.txnDraw.shown : 0;
  const pos = new Map(); items.forEach((x, p) => { if (typeof x === 'number') pos.set(x, p); });
  S.txnDraw = { items, pos, shown: 0 };
  const allSel = rows.length && rows.every(r => S.sel.has(r.id));
  $('#txn-table').innerHTML = rows.length ? `<table>
    ${theadHtml(allSel)}
    <tbody><tr id="txn-more"><td colspan="${visibleCols().length + 2}"></td></tr></tbody>
    <tfoot>${spanRow('', '', `${rows.length.toLocaleString()} transactions`, total)}</tfoot>
  </table>` : `<div class="empty">No transactions match.</div>`;
  setupColumnWidths($('#txn-table table'), 'ledger', [null, ...visibleCols().map(c => c.key), null]);
  if (rows.length) { showMore(Math.max(keep, S.cur !== null ? (pos.get(S.cur) ?? 0) + 1 : 0)); watchMore(); }
  updateTxnControls(); renderSelbar(); writeHash();
}
// Rows draw in batches: BATCH up front, then more whenever the bottom of the drawn rows comes within ~1500px of the
// screen. Totals, select-all and keyboard moves use S.vis (the data), not what's drawn; ensureRow draws ahead on demand.
const BATCH = 200;
function showMore(upTo = 0) {
  const T = S.txnDraw, more = $('#txn-more'); if (!T || !more || T.shown >= T.items.length) return;
  const end = Math.min(T.items.length, Math.max(upTo, T.shown + BATCH));
  more.insertAdjacentHTML('beforebegin', T.items.slice(T.shown, end).map(x => typeof x === 'number' ? rowHtml(S.vis[x], x) : x).join(''));
  T.shown = end; if (T.shown >= T.items.length) more.remove();
}
let moreObserver;
function watchMore() {
  moreObserver?.disconnect();
  const more = $('#txn-more'); if (!more) return;
  // re-observing after each batch re-checks the sentinel, so a tall screen keeps filling until it's out of range
  moreObserver = new IntersectionObserver(es => { if (!es.some(e => e.isIntersecting)) return; showMore(); const m = $('#txn-more'); if (m) { moreObserver.unobserve(m); moreObserver.observe(m); } }, { rootMargin: '0px 0px 1500px 0px' });
  moreObserver.observe(more);
}
function ensureRow(i) { if (S.view !== 'txns') return; const p = S.txnDraw?.pos.get(i); if (p !== undefined && p >= S.txnDraw.shown) showMore(p + 1 + BATCH / 2); }
// The transactions table and the queue are one table drawn twice: same head, cells, editing, keys and selection
// subtotals. Each keeps its own rows in display order (vis), selection, cursor and folded groups: S for the
// transactions, S.q for the queue. tbl() is the one on screen.
const tbl = () => S.view === 'queue' ? S.q : S;
const tblEl = () => $(S.view === 'queue' ? '#queue-list' : '#txn-table');
function rowEditIds(id) {
  const selected = tbl().sel;
  return selected.has(id) ? [...selected] : [id];
}
// Queue rows carry a group key so each action closes the matching item.
function rowHtml(r, i, tag) {
  const t = tag === undefined ? S : S.q, sel = t.sel.has(r.id);
  const expanded = detail?.txn === r.id;
  const toggle = `<button type="button" class="txn-toggle" aria-controls="detail-pane" aria-expanded="${expanded}" aria-label="Open transaction details for ${esc(r.merchant)}" data-tip="Open transaction details"><span aria-hidden="true">›</span></button>`;
  return `<tr data-id="${r.id}" data-i="${i}" ${tag === undefined ? '' : `data-tag="${esc(tag)}"`} class="${sel ? 'sel' : ''} ${t.cur === i ? 'cur' : ''} ${effectiveMark(r)}${expanded ? ' inspecting-row' : ''}">
    <td class="chk"><input type="checkbox" ${sel ? 'checked' : ''}></td>${visibleCols().map(c => CELL[c.key](r)).join('')}${tag === undefined ? ''
      : tag === 'cleared' ? '<td class="act"></td>' : `<td class="act"><button class="btn quiet done">${queueAction(tag)}</button></td>`}<td class="row-details">${toggle}</td>
  </tr>`;
}
// a row can show twice in the queue (once per tag): keep every copy's checkbox in step
function markSel(id) { const on = tbl().sel.has(id); for (const tr of $$(`tr[data-id="${id}"]`, tblEl())) { tr.classList.toggle('sel', on); tr.querySelector('td.chk input').checked = on; } }
function refreshRow(id) {
  // queue rows can appear under several tags and move between groups when edited: redraw the whole list
  if (S.view === 'queue') return renderQueue();
  const tr = $(`#txn-table tr[data-id="${id}"]`); if (!tr) return;
  const r = S.rows[S.rowIdx.get(id)]; tr.outerHTML = rowHtml(r, +tr.dataset.i);
}
function bindTxnTable() {
  bindRows($('#txn-table')); bindRows($('#queue-list'));
  for (const el of $$('.chips', $('#toolbar'))) el.addEventListener('click', e => {
    const f = S.view === 'queue' ? S.q.f : S.f;
    if (e.target.closest('[data-clear-all]')) {
      for (const k in FILTERS) f[k]?.clear();
      f.checks = '';
      if (S.view === 'txns') { f.cpKey = ''; f.missing = false; }
      return renderView();
    }
    const x = e.target.closest('[data-clear]'); if (!x) return;
    const k = x.dataset.clear;
    if (['cpKey', 'checks'].includes(k)) f[k] = '';
    else if (x.dataset.v !== undefined) f[k].delete(x.dataset.v);
    else f[k].clear();
    renderView();
  });
}
// clicks in either table: sort, select, fold a group, move the cursor, edit in place
function bindRows(el) {
  el.addEventListener('click', e => {
    const t = tbl(), th = e.target.closest('th[data-k]');
    if (th) { const k = th.dataset.k; S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : (k === 'date' || k === 'amount' || k === 'checkImage' ? -1 : 1) }; return renderView(); }
    if (e.target.matches('.selall')) {
      const cleared = !!e.target.closest('[data-cleared-table]');
      t.vis.forEach((row, index) => {
        if (S.view === 'queue' && (t.tags[index] === 'cleared') !== cleared) return;
        if (e.target.checked) t.sel.add(row.id); else t.sel.delete(row.id);
      });
      return renderView();
    }
    const grp = e.target.closest('tr.grp');
    if (grp) { const k = grp.dataset.g; t.collapsed.has(k) ? t.collapsed.delete(k) : t.collapsed.add(k); return renderView(); }
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    const id = tr.dataset.id, i = +tr.dataset.i;
    if (t.cur !== i) { $('tr.cur', el)?.classList.remove('cur'); t.cur = i; tr.classList.add('cur'); }
    if (e.target.closest('td.date, td.merch, td.acct, td.owner, td.num, td.row-details, .ck') && !e.target.closest('a')) {
      openDetail({txn:id}, e.target.closest('button') || $('.txn-toggle', tr));
      return;
    }
    if (e.target.matches('td.chk input')) {
      if (e.shiftKey && t.lastIdx !== null) { const [a, b] = [Math.min(t.lastIdx, i), Math.max(t.lastIdx, i)]; for (let j = a; j <= b; j++) e.target.checked ? t.sel.add(t.vis[j].id) : t.sel.delete(t.vis[j].id); renderView(); }
      else { e.target.checked ? t.sel.add(id) : t.sel.delete(id); markSel(id); renderSelbar(); }
      t.lastIdx = i; return;
    }
    const category = e.target.closest('td.cat');
    if (category && !e.target.matches('select')) {
      const ids = rowEditIds(id);
      return ids.length > 1 ? catPicker(category, ids) : editCategory(tr, id);
    }
    if (e.target.closest('td.notes') && !e.target.matches('input')) return editNotes(tr, id);
    const flag = e.target.closest('.confidence');
    if (flag) {
      const ids = rowEditIds(id);
      updateReview(ids, { unsure: !S.rows[S.rowIdx.get(id)].unsure });
      if (e.detail === 0) $(`tr[data-id="${CSS.escape(id)}"] .confidence`, el)?.focus({ preventScroll: true });
      return;
    }
    const followUp = e.target.closest('.follow-up');
    if (followUp) return followUpPopover(followUp, rowEditIds(id));
  });

}
function catSelect(cur) { return `<select>${S.catNames.map(c => catOpt(c, c === cur)).join('')}</select>`; }
function editCategory(tr, id) {
  closeMenus();
  const td = tr.querySelector('td.cat'), r = S.rows[S.rowIdx.get(id)];
  td.innerHTML = catSelect(r.category); const sel = td.querySelector('select'); sel.focus();
  // blur is the one path that rebuilds the row; calling refreshRow directly from change/Escape
  // detached the focused select, which fired a nested blur → second refreshRow → outerHTML error.
  sel.addEventListener('change', () => { setOverlay(id, { category: sel.value }); sel.blur(); });
  sel.addEventListener('blur', () => refreshRow(id));
  sel.addEventListener('keydown', e => { if (e.key === 'Escape') sel.blur(); });
}
function editNotes(tr, id) {
  const td = tr.querySelector('td.notes'), r = S.rows[S.rowIdx.get(id)];
  td.innerHTML = `<input type="text" maxlength="480" value="${esc(r.notes)}">`; const inp = td.querySelector('input'); inp.focus();
  const done = save => { if (save && inp.value !== r.notes) setOverlay(id, { notes: inp.value, noteBy: undefined }); refreshRow(id); };
  inp.addEventListener('blur', () => done(true));
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = r.notes; inp.blur(); } });
}
function updateReview(ids, patch, label) {
  setOverlay(ids, patch, label);
  if (ids.includes(detail?.txn) || S.view === 'queue' || S.f.status.size || ['unsure', 'tags'].includes(S.sort.key) || ids.length > 3) renderView();
  else { ids.forEach(refreshRow); renderSelbar(); }
}
function effectiveMark(row) {
  if (queueKeys(row).length) return 'attention';
  return row.unsure ? 'unsure' : 'good';
}
function bulkEditHeading(action, ids) {
  return ids.length > 1 ? `<div class="grp">${action} for ${ids.length} transactions</div>` : '';
}
async function toggleTagRule(button) {
  const book = S.book, tag = button.dataset.tagRule;
  const enabled = !S.followUpTags.has(tag);
  const buttons = $$('[data-tag-rule]');
  buttons.forEach(b => { b.disabled = true; });
  try {
    let rules;
    if (hosted) rules = await hosted.tagAttention(book, tag, enabled);
    else {
      const response = await fetch(`/api/${book}/tag-attention`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tag, enabled }) });
      if (!response.ok) throw new Error('Could not save tag setting');
      rules = await response.json();
    }
    if (S.book !== book) return;
    const previousRules = S.followUpTags;
    S.followUpTags = new Set(rules);
    for (const row of S.rows) trackQueueExit(row, row, previousRules);
    S.config.followUpTags = rules;
    for (const b of $$('[data-tag-rule]')) b.setAttribute('aria-pressed', String(S.followUpTags.has(b.dataset.tagRule)));
    updateQueueBadge();
    if (S.view !== 'tags') renderView();
    if (detail) renderDetail();
  } catch (error) { setStatus(error.message, true); }
  finally { buttons.forEach(b => { b.disabled = false; }); }
}
function followUpPopover(anchor, ids) {
  closeMenus();
  const pop = $('#pop'), rect = anchor.getBoundingClientRect();
  const rows = ids.map(id => S.rows[S.rowIdx.get(id)]);
  const people = S.consultants.map(person => {
    const current = new Set(rows.map(r => r.consultations[person] || 'none'));
    return `<label class="consult-option">${esc(person)}<select data-consultant="${esc(person)}">
      ${current.size > 1 ? '<option value="" selected disabled>Mixed</option>' : ''}
      ${[['none', 'No request'], ['open', 'Discuss !'], ['discussed', 'Discussed']].map(([value, label]) =>
        `<option value="${value}" ${current.size === 1 && current.has(value) ? 'selected' : ''}>${label}</option>`).join('')}
    </select></label>`;
  }).join('');
  const tags = S.tagNames.map(tag => `<div class="tag-option"><label><input type="checkbox" value="${esc(tag)}"
    ${rows.every(r => r.tags.includes(tag)) ? 'checked' : ''}>${esc(tag)}</label>
    <button type="button" class="tag-attention" data-tag-rule="${esc(tag)}" aria-pressed="${S.followUpTags.has(tag)}" aria-label="Require attention for ${esc(tag)} across this book" title="Require attention for this tag across this book">!</button></div>`).join('');
  pop.innerHTML = bulkEditHeading('Edit tags', ids) + (people ? '<div class="grp">Consultation</div>' + people : '') + (tags ? '<div class="grp">Tags</div>' + tags : '');
  for (const input of $$('input[type="checkbox"]:not(:checked)', pop)) {
    input.indeterminate = rows.some(r => r.tags.includes(input.value));
  }
  pop.hidden = false;
  pop.style.left = Math.max(8, Math.min(rect.left, innerWidth - pop.offsetWidth - 8)) + 'px';
  pop.style.top = Math.max(8, rect.bottom + 4 + pop.offsetHeight > innerHeight ? rect.top - pop.offsetHeight - 4 : rect.bottom + 4) + 'px';
  $('select, input', pop)?.focus({ preventScroll: true });
  for (const button of $$('[data-tag-rule]', pop)) button.onclick = () => toggleTagRule(button);
  pop.onchange = e => {
    const { value, checked, dataset } = e.target;
    if (dataset.consultant) updateReview(ids, row => {
      const consultations = { ...row.consultations };
      if (value === 'none') delete consultations[dataset.consultant];
      else consultations[dataset.consultant] = value;
      return { consultations };
    });
    else if (e.target.type === 'checkbox') updateReview(ids, row => {
      const tags = new Set(row.tags);
      checked ? tags.add(value) : tags.delete(value);
      return { tags: [...tags] };
    });
  };
}

// searchable category picker: type to filter, arrows to move, Enter applies to the given rows
function catPicker(anchor, ids) {
  closeMenus();
  const pop = $('#pop'), rect = anchor.getBoundingClientRect();
  const categories = new Set(ids.map(id => S.rows[S.rowIdx.get(id)].category));
  const cur = categories.size === 1 ? [...categories][0] : null;
  pop.innerHTML = bulkEditHeading('Set category', ids) + `<input type="search" aria-label="Search categories" placeholder="${categories.size > 1 ? 'Mixed values' : 'Category'}" class="pick-q"><div class="pick-list"></div><div class="pick-desc"></div>`;
  pop.hidden = false;
  pop.style.left = Math.max(12, Math.min(rect.left, innerWidth - 300)) + 'px';
  const q = $('.pick-q', pop), list = $('.pick-list', pop); let hi = 0, shown = [];
  const draw = () => {
    const t = q.value.toLowerCase(); shown = S.catNames.filter(c => c.toLowerCase().includes(t)); hi = Math.min(hi, Math.max(0, shown.length - 1));
    list.innerHTML = shown.map((c, i) => `<div class="pick ${i === hi ? 'hi' : ''} ${c === cur ? 'cur' : ''}" data-c="${esc(c)}">${esc(c)}</div>`).join('') || '<div class="muted" style="padding:4px 8px">No match</div>';
    list.children[hi]?.scrollIntoView({ block: 'nearest' });
    // the highlighted category's description, so the keyboard path sees it too
    const d = S.catDesc[shown[hi]] || '', box = $('.pick-desc', pop); box.textContent = d; box.hidden = !d;
  };
  const apply = c => { if (!c) return; setOverlay(ids, { category: c }); closeMenus(); renderView(); };
  q.oninput = () => { hi = 0; draw(); };
  q.onkeydown = e => {
    if (e.key === 'ArrowDown') { hi = Math.min(hi + 1, shown.length - 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { hi = Math.max(hi - 1, 0); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { apply(shown[hi]); e.preventDefault(); }
    else if (e.key === 'Escape') { closeMenus(); }
    e.stopPropagation();
  };
  list.onclick = e => { const p = e.target.closest('.pick'); if (p) apply(p.dataset.c); };
  draw();
  pop.style.top = Math.max(8, rect.bottom + 4 + pop.offsetHeight > innerHeight ? rect.top - pop.offsetHeight - 4 : rect.bottom + 4) + 'px';
  q.focus({ preventScroll: true });
}
// keyboard: cursor row + actions on the selection (or the cursor row when nothing is selected)
function targetIds() { const t = tbl(); return t.sel.size ? [...t.sel] : (t.cur !== null && t.vis[t.cur] ? [t.vis[t.cur].id] : []); }
function moveCursor(d) {
  const t = tbl(), el = tblEl(); if (!t.vis.length) return;
  const prev = t.cur; t.cur = t.cur === null ? (d > 0 ? 0 : t.vis.length - 1) : Math.max(0, Math.min(t.vis.length - 1, t.cur + d));
  if (prev !== null) $(`tr[data-i="${prev}"]`, el)?.classList.remove('cur');
  ensureRow(t.cur); const tr = $(`tr[data-i="${t.cur}"]`, el); if (!tr) return;
  tr.classList.add('cur');
  const r = tr.getBoundingClientRect(), top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--chrome-h')) + 36, bottom = innerHeight - (document.body.classList.contains('has-sel') ? 44 : 0) - 34;
  if (r.top < top || r.bottom > bottom) tr.scrollIntoView({ block: 'center' });
}
const historyModifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
const SHORTCUTS = [[historyModifier + 'Z', 'Undo a transaction edit'], [historyModifier + 'Shift+Z', 'Redo a transaction edit'], ['J / K  or  ↓ / ↑', 'Move the highlight'], ['X  or  Space', 'Select / unselect the highlighted row'], ['Shift + X', 'Select from the last selection to here'],
  ['R', 'Toggle uncertainty'], ['C', 'Set category'], ['T', 'Edit tags'], ['N', 'Edit notes'], ['/', 'Search'], ['Esc', 'Close menus, then clear selection'], ['?', 'This list']];
function showShortcuts() {
  closeMenus();
  const pop = $('#pop'); pop.innerHTML = `<div class="grp">Keyboard</div><table class="keys">${SHORTCUTS.map(([k, d]) => `<tr><td><kbd>${k}</kbd></td><td>${d}</td></tr>`).join('')}</table>`;
  pop.hidden = false; pop.style.left = (innerWidth / 2 - 170) + 'px'; pop.style.top = '96px';
}
function bindKeys() {
  document.addEventListener('keydown', e => {
    if (e.target.closest('#tag-editor')) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
      const input = e.target;
      if (input.isContentEditable || input.closest('textarea, #book-access, #profile-dd') ||
        (input instanceof HTMLInputElement && !['checkbox', 'radio', 'button'].includes(input.type))) return;
      if ((e.shiftKey ? redoStack : undoStack).length) {
        e.preventDefault();
        replayEdit(e.shiftKey);
      }
      return;
    }
    if ((S.view !== 'txns' && S.view !== 'queue') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest('.resize-handle, .cols-menu, #profile-dd, #book-access')) return;
    const tag = e.target.tagName, typing = tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && !['checkbox', 'radio'].includes(e.target.type));
    const pop = $('#pop');
    if (!pop.hidden && !typing) {  // a popover owns the keys: arrows move within it, Enter/Space act, Esc closes
      const items = $$('input, select, button, .pick', pop); let i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'j') { items[Math.min(i + 1, items.length - 1)]?.focus(); e.preventDefault(); }
      else if (e.key === 'ArrowUp' || e.key === 'k') { items[Math.max(i - 1, 0)]?.focus(); e.preventDefault(); }
      else if (e.key === 'Enter' && i >= 0) { items[i].click(); e.preventDefault(); }
      else if (e.key === 'Escape') { closeMenus(); }
      else if (e.key !== ' ' && e.key !== 'Tab') e.preventDefault();  // swallow row shortcuts while the popover is up
      return;
    }
    if ($('.panel, .dd-menu')) { if (e.key === 'Escape') closeMenus(); return; }  // toolbar menus: no row shortcuts
    if (e.target.closest('#detail-pane')) return;
    if (typing || (e.target.closest('button') && [' ', 'Enter'].includes(e.key))) return;
    const t = tbl(), el = tblEl(), k = e.key, ids = targetIds(), anchor = () => (t.cur !== null && $(`tr[data-i="${t.cur}"]`, el)) || $('#selbar') || document.body;
    if (k === 'j' || k === 'ArrowDown') { moveCursor(1); e.preventDefault(); }
    else if (k === 'k' || k === 'ArrowUp') { moveCursor(-1); e.preventDefault(); }
    else if ((k === 'x' || k === ' ' || k === 'X') && t.cur !== null) {
      const id = t.vis[t.cur].id;
      if (k === 'X' && t.lastIdx !== null) { const [a, b] = [Math.min(t.lastIdx, t.cur), Math.max(t.lastIdx, t.cur)]; for (let j = a; j <= b; j++) t.sel.add(t.vis[j].id); renderView(); }
      else { t.sel.has(id) ? t.sel.delete(id) : t.sel.add(id); markSel(id); renderSelbar(); }
      t.lastIdx = t.cur; e.preventDefault();
    }
    else if (k === 'r' && ids.length) { updateReview(ids, { unsure: !ids.every(id => S.rows[S.rowIdx.get(id)].unsure) }); e.preventDefault(); }
    else if (k === 'c' && ids.length) { catPicker(anchor(), ids); e.preventDefault(); }
    else if (k === 't' && ids.length) { followUpPopover(anchor(), ids); e.preventDefault(); }
    else if (k === 'n' && ids.length === 1) { const tr = (t.cur !== null && t.vis[t.cur]?.id === ids[0] && $(`tr[data-i="${t.cur}"]`, el)) || $(`tr[data-id="${ids[0]}"]`, el); if (tr) { editNotes(tr, ids[0]); e.preventDefault(); } }
    else if (k === '/') { $(S.view === 'queue' ? '#queue-search' : '#q').focus(); e.preventDefault(); }
    else if (k === '?') { $('#pop').hidden ? showShortcuts() : closeMenus(); }
    else if (k === 'Escape') { if (!$('#pop').hidden || $('.panel, .dd-menu')) closeMenus(); else if (t.sel.size) { t.sel.clear(); renderView(); } }
  });
}
// ---------- selection bar ----------
function renderSelbar() {
  const bar = $('#selbar');
  if (S.view === 'txns' || S.view === 'queue') {
    const t = tbl(), rows = [...t.sel].map(id => S.rows[S.rowIdx.get(id)]).filter(Boolean);
    if (!rows.length) { bar.hidden = true; document.body.classList.remove('has-sel'); return; }
    const sum = rows.reduce((s, r) => s + r.amount, 0);
    bar.innerHTML = `<span class="val"><b>${rows.length}</b> selected</span><span class="val">Sum <b>${fmt2(sum)}</b></span><span class="val">Avg <b>${fmt2(sum / rows.length)}</b></span>
      <span class="spacer"></span>
      <select id="bulk-cat"><option value="">Set category…</option>${S.catNames.map(c => catOpt(c, false)).join('')}</select>
      <button class="btn" id="bulk-tags">Tags</button>
      <button class="btn" id="bulk-confidence">${rows.every(r => r.unsure) ? 'Clear uncertainty' : 'Mark uncertain'}</button>
      <button class="btn quiet" id="bulk-clear">${SVG.x} Clear</button>`;
    $('#bulk-cat').onchange = e => { if (!e.target.value) return; setOverlay(rows.map(r => r.id), { category: e.target.value }); renderView(); };
    $('#bulk-tags').onclick = e => followUpPopover(e.target, rows.map(r => r.id));
    $('#bulk-confidence').onclick = () => {
      updateReview(rows.map(r => r.id), { unsure: !rows.every(r => r.unsure) });
    };
    $('#bulk-clear').onclick = () => { t.sel.clear(); renderView(); };
  } else {
    // summary: the selection subtotal is a sticky footer row in the table itself, so each sum sits under its own column
    bar.hidden = true; document.body.classList.remove('has-sel');
    const table = $('#sum-table table'); if (!table) return;
    table.querySelector('tfoot')?.remove();
    const ids = [...S.sum.sel]; table.classList.toggle('has-sel', !!ids.length);
    if (!ids.length || !S.sumCtx) return;
    const { periods, nodeById, val } = S.sumCtx;
    const cells = periods.map(p => { const v = ids.reduce((s, id) => s + (nodeById.get(id) ? scaled(val(nodeById.get(id), p.id), p) : 0), 0); return `<td class="num ${p.month ? 'mcol' : ''} ${numCls(v)}">${Math.round(v) === 0 ? '–' : fmt0(v)}</td>`; }).join('');
    table.insertAdjacentHTML('beforeend', `<tfoot><tr><td class="chk"></td><td class="name"><span class="slot"></span>${ids.length} selected<span class="clr" id="sel-clear" title="Clear selection">${SVG.x}</span></td>${cells}</tr></tfoot>`);
    $('#sel-clear').onclick = () => { S.sum.sel.clear(); renderSummary(); };
    return;
  }
  bar.hidden = false; document.body.classList.add('has-sel');
}

// ---------- summary: math ----------
function catMonth() {
  if (S.catMonth) return S.catMonth;
  const m = new Map(); const add = (c, ym, v) => { let x = m.get(c); if (!x) m.set(c, x = new Map()); x.set(ym, (x.get(ym) || 0) + v); };
  for (const r of S.rows) {
    const parts = r.splits ? r.splits : [{ category: r.category, amount: r.amount }];
    const start = r.effectiveMonth || r.month, n = r.spread || 1;
    for (const p of parts) for (let i = 0; i < n; i++) add(p.category, monthAdd(start, i), p.amount / n);
  }
  return S.catMonth = m;
}
function dataBounds() {
  const acct = S.feedAccts.map(a => a.start).sort()[0].slice(0, 7), cfg = (S.config.dataStart || '').slice(0, 7);
  const start = cfg > acct ? cfg : acct;
  if (start >= thisMonth()) S.sum.curMonth = true;
  const end = S.sum.curMonth ? thisMonth() : monthAdd(thisMonth(), -1);
  return { start, end };
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtMon = ym => MON[+ym.slice(5, 7) - 1];
const fmtMonYr = ym => `${fmtMon(ym)} '${ym.slice(2, 4)}`;
function periods() {
  const { start, end } = dataBounds(), s = S.sum, out = [];
  // a partial current month counts as its elapsed fraction (day of month / days in month), not as a whole month
  const now = new Date(), frac = now.getDate() / new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const span = (a, b) => monthDiff(a, b) + (b === thisMonth() ? frac : 1);
  const clip = (a, b) => { a = a < start ? start : a; b = b > end ? end : b; return a > b ? null : { s: a, e: b, months: span(a, b) }; };
  let r = clip(monthAdd(end, -11), end);
  if (r) out.push({ id: 'ttm', label: 'Trailing 12', sub: `${fmtMonYr(r.s)}–${fmtMonYr(r.e)}`, ...r });
  const c = s.custom, cEnd = c.to || end, cStart = c.from || start;
  r = clip(cStart, cEnd > thisMonth() ? thisMonth() : cEnd);
  if (c.to && c.to >= thisMonth()) r = r && { s: r.s, e: thisMonth(), months: span(r.s, thisMonth()) };
  if (r) out.push({ id: 'custom', label: 'Custom', sub: `${fmtMonYr(r.s)}–${fmtMonYr(r.e)}`, custom: true, ...r });
  const y0 = +start.slice(0, 4), y1 = +end.slice(0, 4);
  for (let y = y1; y >= y0; y--) {
    r = clip(`${y}-01`, `${y}-12`); if (!r) continue;
    const col = { id: String(y), label: y === y1 ? `${y} YTD` : String(y), sub: `${fmtMon(r.s)}–${fmtMon(r.e)}`, year: true, open: s.openYears.has(String(y)), ...r };
    if (col.open) { col.sub_cols = []; for (let ym = r.e; ym >= r.s; ym = monthAdd(ym, -1)) col.sub_cols.push({ id: 'm:' + ym, label: fmtMon(ym), s: ym, e: ym, months: 1, month: true, partial: ym === thisMonth() }); }
    out.push(col);
  }
  if (s.asc) { out.reverse(); for (const p of out) p.sub_cols?.reverse(); }
  return out;
}
// in calendar order a year's Avg column follows its months; newest-first it leads them
const leafCols = P => P.flatMap(p => p.sub_cols ? (S.sum.asc ? [...p.sub_cols, p] : [p, ...p.sub_cols]) : [p]);
const summaryColumns = (top = periods()) => top.map(p => ({ key: p.id, label: p.label }));
const fmtMonths = m => Number.isInteger(m) ? `${m} mo` : `${m.toFixed(1)} mo`;
function scaled(v, p) { const m = S.sum.mode; if (p.month || m === 'total') return v; return m === 'annual' ? v / p.months * 12 : v / p.months; }
function buildTree() {
  const tree = JSON.parse(JSON.stringify(S.config.tree)), inTree = new Set(treeCats({ children: tree }));
  const used = new Set(catMonth().keys());
  const unassigned = [...used].filter(c => !inTree.has(c)).sort(byName);
  // first, so stray categories are the first thing seen; they count toward Total like any group
  if (unassigned.length) tree.unshift({ id: 'unassigned', name: 'Unassigned', categories: unassigned, unassigned: true });
  return tree;
}

// ---------- summary: render ----------
function applyPreset(id) {
  const s = S.sum;
  s.preset = Object.hasOwn(s.presets, id) ? id : DEFAULT_SUMMARY_PRESET;
  s.excluded = new Set(s.presets[s.preset].exclude);
}
const presetModified = () => !setEq(S.sum.excluded, new Set(S.sum.presets[S.sum.preset]?.exclude || []));
function renderSumControls() {
  const s = S.sum, mod = presetModified();
  $('#sum-controls').innerHTML = `
    <select id="preset" title="Summary view">${Object.entries(s.presets).map(([k, p]) => `<option value="${esc(k)}" ${s.preset === k ? 'selected' : ''}>${esc(p.name)}${mod && s.preset === k ? ' · modified' : ''}</option>`).join('')}</select>
    <button class="btn quiet" id="preset-reset" title="Reset to preset" ${mod ? '' : 'hidden'}>${SVG.reset}</button>
    <select id="mode" title="How aggregate columns are expressed">${[['monthly', 'Monthly average'], ['annual', 'Annualized'], ['total', 'Total']].map(([v, l]) => `<option value="${v}" ${s.mode === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <span class="count" id="sum-note"></span>
    <div class="toolbar-end"><span class="dd" id="opts-dd"><button class="btn ${s.curMonth || s.showEmpty || s.asc || s.showDesc ? 'on' : ''}" id="opts" aria-expanded="false">${SVG.sliders} View options</button></span>${columnsButton()}${exportButton(true)}</div>`;
  $('#opts').onclick = () => {
    if ($('#opts-dd .dd-menu')) return closeMenus();
    closeMenus();
    const menu = document.createElement('div'); menu.className = 'dd-menu opts-menu';
    const opt = (k, label, hint) => `<label><input type="checkbox" data-opt="${k}" ${s[k] ? 'checked' : ''}><span>${label}${hint ? `<small>${hint}</small>` : ''}</span></label>`;
    menu.innerHTML = opt('curMonth', 'Include current month', 'prorated by days elapsed') + opt('showEmpty', 'Show empty rows') + opt('asc', 'Calendar order', 'oldest first, left to right') + opt('showDesc', 'Category descriptions', 'faint text after each name');
    menu.onchange = e => { const k = e.target.dataset.opt; if (!k) return; s[k] = e.target.checked; renderSummary(); $('#opts').classList.toggle('on', s.curMonth || s.showEmpty || s.asc || s.showDesc); };
    $('#opts-dd').appendChild(menu);
    $('#opts').setAttribute('aria-expanded', 'true');
  };
  $('#preset').onchange = e => { applyPreset(e.target.value); renderSumControls(); renderSummary(); };
  $('#preset-reset').onclick = () => { applyPreset(s.preset); renderSumControls(); renderSummary(); };
  $('#mode').onchange = e => { s.mode = e.target.value; renderSumControls(); renderSummary(); };
}
function allGroupIds(tree) { const out = []; (function w(ns) { for (const n of groupsOf(ns)) { out.push(n.id); w(subGroups(n)); } })(tree); return out; }
const hasGrandchildren = n => subGroups(n).some(c => c.children || c.categories);
const summaryHeaderObserver = new ResizeObserver(() => {
  const head = $('#sum-table thead');
  if (!head?.getClientRects().length) return;
  document.documentElement.style.setProperty('--th1-h', head.rows[0].getBoundingClientRect().height + 'px');
  document.documentElement.style.setProperty('--thead-h', head.getBoundingClientRect().height + 'px');
});
function renderSummary() {
  const s = S.sum, tree = buildTree(), allTop = periods(), cm = catMonth(), { end } = dataBounds();
  const shown = new Set(columnLayouts.summary.entries(summaryColumns(allTop), false).filter(c => c.on).map(c => c.key));
  const TOP = allTop.filter(p => shown.has(p.id)), P = leafCols(TOP), allPeriods = leafCols(allTop);
  if (!s.collapsed) {
    s.collapsed = new Set();
    (function w(ns) { for (const n of groupsOf(ns)) { if (n.folded || n.episode || s.excluded.has(n.id) || (n.active?.to && n.active.to.slice(0, 7) < end)) s.collapsed.add(n.id); w(subGroups(n)); } })(tree);
  }
  const catP = new Map();
  for (const [c, months] of cm) { const m = {}; for (const p of allPeriods) { let v = 0; for (const [ym, x] of months) if (ym >= p.s && ym <= p.e) v += x; m[p.id] = v; } catP.set(c, m); }
  // zeros render as a faint dash: keeps the grid readable without the weight of a digit
  const cell = (v, p, extra = '') => `<td class="num ${p.month ? 'mcol' : ''} ${numCls(v)} ${extra}" data-pid="${p.id}">${Math.round(v) === 0 ? '–' : fmt0(v)}</td>`;
  const memo = new Map(), nodeById = new Map();
  const val = (n, pid) => {
    const k = n.id + '|' + pid; if (memo.has(k)) return memo.get(k);
    let v = 0; for (const c of ownCats(n)) if (!s.excluded.has('cat:' + c)) v += catP.get(c)?.[pid] || 0;
    for (const ch of subGroups(n)) if (!s.excluded.has(ch.id)) v += val(ch, pid);
    memo.set(k, v); return v;
  };
  const anyVal = n => allPeriods.some(p => Math.abs(val(n, p.id)) >= 0.5);
  const exportRows = [];
  let body = '';
  // with "Category descriptions" on, each description trails its name in faint text and fades out at the column's edge; hover shows it whole
  const descSpan = t => s.showDesc && t ? `<span class="cdesc" ${tipAttr(t)}>${esc(t)}</span>` : '';
  const catRow = (c, depth, off) => {
    const vals = catP.get(c) || {}; if (!s.showEmpty && !allPeriods.some(p => Math.abs(vals[p.id] || 0) >= 0.5)) return '';
    const id = 'cat:' + c; nodeById.set(id, { id, categories: [c] });
    const ex = s.excluded.has(id);
    const values = P.map(p => scaled(vals[p.id] || 0, p));
    exportRows.push(['Category', depth, c, off || ex ? 'No' : 'Yes', ...values]);
    // a leaf's glyph sits in the slot a group's chevron uses, so sibling labels start at the same x
    return `<tr data-node="${esc(id)}" class="leaf ${s.sel.has(id) ? 'sel' : ''} ${off || ex ? 'off' : ''} ${ex ? 'ex' : ''}"><td class="chk"><input type="checkbox" ${s.sel.has(id) ? 'checked' : ''}></td>
      <td class="name"><div class="nw"><span class="ind" style="width:${depth * 16}px"></span><span class="slot">${catIcon(c)}</span><span class="nm" ${tipAttr(S.catDesc[c])}>${esc(c)}</span><span class="tog" data-tog="${esc(id)}" title="${ex ? 'Excluded — click to include' : 'Included — click to exclude'}">${ex ? SVG.eyeOff : SVG.eye}</span>${descSpan(S.catDesc[c])}</div></td>
      ${P.map((p, i) => cell(values[i], p)).join('')}</tr>`;
  };
  const visibleGroups = [];
  const walk = (ns, depth, off) => {
    for (const n of ns) {
      nodeById.set(n.id, n);
      const isOff = off || s.excluded.has(n.id), open = !s.collapsed.has(n.id);
      const inactive = n.active?.to && n.active.to.slice(0, 7) < end;
      if (!s.showEmpty && !anyVal(n) && !n.unassigned) continue;
      const tog = `<span class="tog" data-tog="${n.id}" title="${s.excluded.has(n.id) ? 'Excluded — click to include' : 'Included — click to exclude'}">${s.excluded.has(n.id) ? SVG.eyeOff : SVG.eye}</span>`;
      visibleGroups.push(n.id);
      const values = P.map(p => scaled(val(n, p.id), p));
      exportRows.push(['Group', depth, n.name, isOff ? 'No' : 'Yes', ...values]);
      const allOpen = allGroupIds([n]).every(id => !s.collapsed.has(id));
      const subTog = hasGrandchildren(n) ? `<span class="subtog" data-sub="${n.id}" data-open="${allOpen ? 1 : 0}" title="${allOpen ? 'Collapse this group and everything under it' : 'Expand this group and everything under it'}">${allOpen ? SVG.collapseAll : SVG.expandAll}</span>` : '';
      body += `<tr class="grp d${Math.min(depth, 4)} ${isOff ? 'off' : ''} ${s.excluded.has(n.id) ? 'ex' : ''} ${inactive ? 'inactive' : ''} ${s.sel.has(n.id) ? 'sel' : ''}" data-node="${n.id}">
        <td class="chk"><input type="checkbox" ${s.sel.has(n.id) ? 'checked' : ''}></td>
        <td class="name"><div class="nw"><span class="ind" style="width:${depth * 16}px"></span><span class="tri" data-tri="${n.id}">${open ? '▾' : '▸'}</span><span class="nm" ${tipAttr(n.notes)}>${esc(n.name)}</span>${n.active?.to ? `<span class="note">ended ${n.active.to.slice(0, 7)}</span>` : ''}${tog}${subTog}${descSpan(n.notes)}</div></td>
        ${P.map((p, i) => cell(values[i], p)).join('')}</tr>`;
      if (open) {
        for (const c of n.categories || []) body += catRow(c, depth + 1, isOff);
        for (const x of n.children || []) if (typeof x === 'string') body += catRow(x, depth + 1, isOff); else walk([x], depth + 1, isOff);
      }
    }
  };
  // the tree is the top level; presets decide which of it counts. Total is the one summary row, pinned on top.
  for (const x of tree) if (typeof x === 'string') body += catRow(x, 0, false); else walk([x], 0, false);
  const root = { id: '', children: tree }, net = pid => val(root, pid);
  const netCats = summaryCategories(tree, s.excluded).filter(entry => entry.included).map(entry => entry.category);
  nodeById.set('net', { id: 'net', categories: netCats });
  const canExpand = visibleGroups.some(id => s.collapsed.has(id));
  const actionLabel = canExpand ? 'Expand all groups' : 'Collapse all groups';
  const totalToggle = visibleGroups.length ? `<button type="button" class="total-group-toggle" data-all-groups="${canExpand ? 'expand' : 'collapse'}" title="${actionLabel}" aria-label="${actionLabel}">${canExpand ? SVG.expandAll : SVG.collapseAll}</button>` : '';
  const totals = P.map(p => scaled(net(p.id), p));
  exportRows.unshift(['Total', 0, 'Total', '', ...totals]);
  const totalRow = `<tr class="total" data-node="net"><td class="chk"></td><td class="name"><span class="slot"></span>Total${totalToggle}</td>${P.map((p, i) => cell(totals[i], p)).join('')}</tr>`;
  S.sumCtx = { periods: P, nodeById, val, exportRows };
  const anyOpen = TOP.some(p => p.open);
  const th1 = TOP.map(p => {
    // a year's whole header cell toggles its months, not just the chevron
    const tri = p.year ? `<span class="tri">${p.open ? '▾' : '▸'}</span>` : '';
    const pick = p.custom ? ` <span class="pick" data-custom title="Set range">▾</span>` : '';
    return `<th class="num ${p.custom ? 'custom' : ''} ${p.year ? 'yrh' : ''} ${p.open ? 'openyr' : ''} ${s.asc ? 'asc' : ''}" ${p.year ? `data-year="${p.id}"` : ''} ${p.open ? `colspan="${1 + p.sub_cols.length}"` : anyOpen ? 'rowspan="2"' : ''} title="${p.year ? (p.open ? 'Hide months · ' : 'Show months · ') : ''}${fmtMonths(p.months)}${p.e === thisMonth() ? ' · current month prorated' : ''}">${tri}${esc(p.label)}${pick}<span class="sub">${esc(p.sub)}</span>${p.open ? '' : resizeHandle(p.id, esc(p.label))}</th>`;
  }).join('');
  const aggregate = s.mode === 'monthly' ? 'Avg' : s.mode === 'annual' ? 'Annual' : 'Total';
  const th2 = anyOpen ? `<tr>${TOP.filter(p => p.open).map(p => {
    const agg = `<th class="num yr">${aggregate}${resizeHandle(p.id, `${p.id} ${aggregate}`)}</th>`;
    const months = p.sub_cols.map(m => `<th class="num mcol" ${m.partial ? 'title="Partial month"' : ''}>${m.label}${m.partial ? '*' : ''}${resizeHandle(m.id, `${m.label} ${p.id}`)}</th>`).join('');
    return s.asc ? months + agg : agg + months;
  }).join('')}</tr>` : '';
  $('#sum-table').innerHTML = `<table class="${anyOpen ? 'two' : ''}">
    <thead><tr><th class="chk" ${anyOpen ? 'rowspan="2"' : ''}></th><th class="name" aria-label="Category" ${anyOpen ? 'rowspan="2"' : ''}>${resizeHandle('name', 'Category')}</th>${th1}</tr>${th2}</thead>
    <tbody>${totalRow}${body}</tbody>
  </table>`;
  const table = $('#sum-table table');
  setupColumnWidths(table, 'summary', [null, 'name', ...P.map(p => p.id)], table.tBodies[0].rows[0]);
  summaryHeaderObserver.disconnect();
  summaryHeaderObserver.observe(table.tHead);
  summaryHeaderObserver.observe(table.tHead.rows[0]);
  const unassigned = tree.find(n => n.unassigned);
  $('#sum-note').textContent = `${dataBounds().start} to ${end}${unassigned ? ` · ${unassigned.categories.length} unassigned categor${unassigned.categories.length === 1 ? 'y' : 'ies'}` : ''}`;
  renderSelbar(); writeHash();
}
function customPopover(anchor) {
  const pop = $('#pop'), rect = anchor.getBoundingClientRect(), s = S.sum, { start, end } = dataBounds();
  const shortcuts = [['All time', '', ''], ['Last 3 mo', monthAdd(end, -2), ''], ['Last 6 mo', monthAdd(end, -5), ''], ['Prev 12 mo', monthAdd(end, -23), monthAdd(end, -12)]];
  pop.innerHTML = `<div class="dates"><input type="month" id="cfrom" value="${esc(s.custom.from || start)}" min="${start}"><span class="muted">to</span><input type="month" id="cto" value="${esc(s.custom.to || end)}"></div>
    <div class="row">${shortcuts.map(([l, f, t]) => `<button class="btn" data-f="${f}" data-t="${t}">${l}</button>`).join('')}</div>`;
  pop.hidden = false;
  pop.style.left = Math.max(12, Math.min(rect.left, innerWidth - pop.offsetWidth - 12)) + 'px';
  pop.style.top = rect.bottom + 4 + 'px';
  pop.onchange = () => { s.custom = { from: $('#cfrom', pop).value, to: $('#cto', pop).value }; renderSummary(); };
  pop.onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; s.custom = { from: b.dataset.f, to: b.dataset.t }; renderSummary(); closeMenus(); };
}
function bindSummary() {
  $('#sum-table').addEventListener('click', e => {
    const s = S.sum;
    const yr = e.target.closest('[data-year]'); if (yr) { const y = yr.dataset.year; s.openYears.has(y) ? s.openYears.delete(y) : s.openYears.add(y); return renderSummary(); }
    if (e.target.closest('th.custom')) return customPopover(e.target.closest('th'));
    const tri = e.target.closest('[data-tri]'); if (tri) { const id = tri.dataset.tri; s.collapsed.has(id) ? s.collapsed.delete(id) : s.collapsed.add(id); return renderSummary(); }
    const allGroups = e.target.closest('[data-all-groups]');
    if (allGroups) {
      const action = allGroups.dataset.allGroups;
      s.collapsed = action === 'expand' ? new Set() : new Set(allGroupIds(buildTree()));
      renderSummary();
      $('#sum-table [data-all-groups]').focus({ preventScroll: true });
      return;
    }
    const sub = e.target.closest('[data-sub]'); if (sub) {
      const ids = allGroupIds([findNode(buildTree(), sub.dataset.sub)]);
      sub.dataset.open === '1' ? ids.forEach(id => s.collapsed.add(id)) : ids.forEach(id => s.collapsed.delete(id));
      return renderSummary();
    }
    const tog = e.target.closest('[data-tog]'); if (tog) {
      const id = tog.dataset.tog;
      if (s.excluded.has(id)) s.excluded.delete(id); else { s.excluded.add(id); if (!id.startsWith('cat:')) s.collapsed.add(id); }
      renderSumControls(); return renderSummary();
    }
    const tr = e.target.closest('tr[data-node]'); if (!tr) return;
    const id = tr.dataset.node;
    if (e.target.matches('td.chk input')) { e.target.checked ? s.sel.add(id) : s.sel.delete(id); tr.classList.toggle('sel', e.target.checked); return renderSelbar(); }
    const td = e.target.closest('td.num');
    if (td) {
      const n = S.sumCtx.nodeById.get(id), p = leafCols(S.sumCtx.periods).find(x => x.id === td.dataset.pid); if (!n || !p || p.na) return;
      const cats = treeCats(n);
      S.f = { ...DEFAULT_F(), cats: new Set(cats), range: 'custom', from: p.s + '-01', to: monthEnd(p.e) };
      S.sel.clear(); setView('txns'); renderTxnControls(); return renderTxnTable();
    }
    if (e.target.closest('td.name') && tr.classList.contains('grp')) { s.collapsed.has(id) ? s.collapsed.delete(id) : s.collapsed.add(id); renderSummary(); }
  });
}

// ---------- queue ----------
// Each reason for attention has its own Queue action.
function queueKeys(row, rules = S.followUpTags) {
  const requests = Object.entries(row.consultations).filter(([, state]) => state === 'open').map(([person]) => `open:${person}`);
  return [...requests, ...row.tags.filter(tag => rules.has(tag)).map(tag => `tag:${tag}`)];
}
function trackQueueExit(before, after, previousRules = S.followUpTags) {
  let cleared = S.q.clearedByBook.get(S.book);
  if (queueKeys(after).length) {
    cleared?.delete(after.id);
  } else if (S.view === 'queue') {
    const reasons = queueKeys(before, previousRules);
    if (!reasons.length || !transactionMatcher(S.q.f)(before)) return;
    if (!cleared) S.q.clearedByBook.set(S.book, cleared = new Map());
    cleared.set(after.id, reasons);
  }
}
function queueAction(key) {
  return key.startsWith('open:') ? 'Mark discussed' : 'Remove tag';
}
function updateQueueBadge() {
  const n = S.rows.filter(row => queueKeys(row).length).length, el = $('#queue-n');
  const current = S.books.find(b => b.id === S.book);
  if (current) current.queue_count = n;
  const menuCount = $('#book-dd input:checked ~ .book-queue');
  if (menuCount) menuCount.textContent = n.toLocaleString() + ' in queue';
  if (!el) return;
  el.textContent = n; el.hidden = !n;
}
function renderQueue() {
  const Q = S.q, prev = Q.cur !== null && Q.vis[Q.cur] ? `${Q.vis[Q.cur].id}|${Q.tags[Q.cur]}` : null;
  const matches = transactionMatcher(Q.f);
  const filterCount = activeFilterCount(Q.f);
  updateFiltersButton($('#queue-controls'), filterCount);
  renderFilterChips($('#queue-chips'), Q.f);
  const order = [...S.consultants.map(p => `open:${p}`), ...[...S.followUpTags].map(t => `tag:${t}`)];
  if (!order.includes(Q.reason)) Q.reason = '';
  const reason = $('#queue-reason');
  reason.innerHTML = '<option value="">All reasons</option>' + order.map(key => `<option value="${esc(key)}">${esc(reviewStatusLabel(key))}</option>`).join('');
  reason.value = Q.reason;
  const groups = new Map(order.map(key => [key, []]));
  const open = [];
  for (const row of sortRows(S.rows.filter(matches))) {
    const keys = queueKeys(row).filter(key => !Q.reason || key === Q.reason);
    if (keys.length) open.push(row);
    for (const key of keys) groups.get(key).push(row);
  }
  const history = Q.clearedByBook.get(S.book) || new Map();
  const cleared = sortRows([...history].filter(([, keys]) => !Q.reason || keys.includes(Q.reason))
    .map(([id]) => S.rows[S.rowIdx.get(id)]).filter(row => row && matches(row) && !queueKeys(row).length));
  const ids = new Set([...open, ...cleared].map(r => r.id));
  Q.sel = new Set([...Q.sel].filter(id => ids.has(id)));
  const anchor = Q.lastIdx === null ? null : Q.vis[Q.lastIdx]?.id;
  const anchorGroup = Q.lastIdx === null ? null : Q.tags[Q.lastIdx];
  Q.vis = [...cleared]; Q.tags = cleared.map(() => 'cleared');
  for (const [key, rows] of groups) {
    if (Q.collapsed.has(key)) continue;
    for (const row of rows) {
      Q.vis.push(row);
      Q.tags.push(key);
    }
  }
  const anchorIndex = anchor ? Q.vis.findIndex((row, i) => row.id === anchor && Q.tags[i] === anchorGroup) : -1;
  Q.lastIdx = anchorIndex >= 0 ? anchorIndex : null;
  const cur = prev ? Q.vis.findIndex((row, i) => `${row.id}|${Q.tags[i]}` === prev) : -1;
  Q.cur = cur >= 0 ? cur : null;
  let index = cleared.length;
  let body = '';
  for (const [key, rows] of groups) {
    if (!rows.length) continue;
    const shut = Q.collapsed.has(key);
    body += spanRow('grp', `data-g="${esc(key)}"`, `<span class="tri">${shut ? '▸' : '▾'}</span>${tagChip(reviewStatusLabel(key))}<span class="n">${rows.length}</span>`, rows.reduce((sum, row) => sum + row.amount, 0), 1);
    if (!shut) for (const row of rows) body += rowHtml(row, index++, key);
  }
  const count = open.length;
  const activeVisible = Q.vis.slice(cleared.length);
  const allSel = activeVisible.length && activeVisible.every(row => Q.sel.has(row.id));
  const total = open.reduce((sum, row) => sum + row.amount, 0);
  const countLabel = `${count} open item${count === 1 ? '' : 's'}`;
  const narrowed = Boolean(Q.reason || Q.f.q.trim() || filterCount);
  const bookCount = S.books.find(book => book.id === S.book).queue_count;
  $('#queue-count').textContent = narrowed ? `${count.toLocaleString()} of ${bookCount.toLocaleString()} open` : `${count.toLocaleString()} open`;
  const activeTable = count ? `<table>${theadHtml(allSel, '<th class="act"></th>')}<tbody>${body}</tbody>
      <tfoot>${spanRow('', '', countLabel, total, 1)}</tfoot></table>`
    : `<div class="empty">${narrowed ? 'No open items match.' : 'Nothing open'}</div>`;
  const clearedTable = cleared.length ? `<section class="queue-cleared" aria-label="Recently cleared">
    <header><h2>Recently cleared <span class="muted">${cleared.length}</span></h2>
    <button type="button" class="btn" data-dismiss-cleared>Dismiss</button></header>
    <table data-cleared-table>${theadHtml(cleared.every(row => Q.sel.has(row.id)), '<th class="act"></th>')}
    <tbody>${cleared.map((row, i) => rowHtml(row, i, 'cleared')).join('')}</tbody></table></section>` : '';
  $('#queue-list').innerHTML = clearedTable + activeTable;
  for (const table of $$('#queue-list table')) setupColumnWidths(table, 'ledger', [null, ...visibleCols().map(c => c.key), null, null]);
  renderSelbar(); writeHash();
}
function bindQueue() {
  $('#queue-controls').innerHTML = `<select id="queue-reason" aria-label="Queue reason"></select><span class="count" id="queue-count"></span>
    <div class="toolbar-end">${toolbarSearch('queue-search', 'Search queue', S.q.f.q)}${filtersButton}<span class="sep"></span>${columnsButton()}${keyboardButton}</div>`;
  $('#queue-search').oninput = e => { S.q.f.q = e.target.value; renderQueue(); };
  $('#queue-reason').onchange = e => { S.q.reason = e.target.value; renderQueue(); };
  const el = $('#queue-list');
  el.addEventListener('click', e => {
    if (e.target.closest('[data-dismiss-cleared]')) {
      const cleared = S.q.clearedByBook.get(S.book);
      for (const row of S.q.vis) {
        if (cleared.has(row.id)) {
          cleared.delete(row.id);
          if (detail?.txn === row.id) closeDetail();
        }
      }
      return renderQueue();
    }
    const btn = e.target.closest('button.done'); if (!btn) return;
    const tr = btn.closest('tr'), id = tr.dataset.id, key = tr.dataset.tag;
    let patch;
    if (key.startsWith('open:')) {
      const person = key.slice(5);
      patch = row => ({ consultations: { ...row.consultations, [person]: 'discussed' } });
    } else {
      const tag = key.slice(4);
      patch = row => ({ tags: row.tags.filter(value => value !== tag) });
    }
    const row = S.rows[S.rowIdx.get(id)];
    const action = key.startsWith('open:') ? consultationLabel(key.slice(5), 'discussed') : `Removed ${key.slice(4)}`;
    updateReview([id], patch, action + ' · ' + row.merchant + ' · ' + row.date + ' · ' + fmt2(row.amount));
  });
}
let undoTimer;
function showHistoryToast(message, redo) {
  const el = $('#toast'); clearTimeout(undoTimer);
  el.innerHTML = `<span>${esc(message)}</span><button class="btn">${redo ? 'Redo' : 'Undo'}</button>`;
  el.hidden = false;
  el.querySelector('button').onclick = () => replayEdit(redo);
  undoTimer = setTimeout(() => { el.hidden = true; }, 10000);
}
// show one row in the transactions view: all-time range, no other filters, cursor on the row
function jumpTo(id) {
  S.f = DEFAULT_F(); S.f.range = 'all'; S.sel.clear();
  setView('txns'); renderTxnControls(); renderTxnTable();
  const i = S.vis.findIndex(r => r.id === id); if (i < 0) return;
  S.cur = i; ensureRow(i); const tr = $(`#txn-table tr[data-i="${i}"]`); if (!tr) return;
  tr.classList.add('cur', 'flash'); tr.scrollIntoView({ block: 'center' });
}

// open the transactions view on one account or category, all time
function showTxns(f) {
  S.f = { ...DEFAULT_F(), range: 'all', ...f }; S.sel.clear();
  setView('txns'); renderTxnControls(); renderTxnTable();
}

// ---------- tag directory ----------
function renderTags() {
  $('#consultant-count').textContent = S.consultants.length.toLocaleString();
  $('#tag-count').textContent = S.tagNames.length.toLocaleString();
  const counts = new Map();
  for (const row of S.rows) {
    const statuses = new Set([...row.tags.map(tag => 'tag:' + tag),
      ...Object.entries(row.consultations).map(([person, state]) => state + ':' + person)]);
    for (const status of statuses) counts.set(status, (counts.get(status) || 0) + 1);
  }
  const link = (status, label) => `<button type="button" class="tag-link" data-show-status="${esc(status)}" aria-label="Show transactions: ${esc(reviewStatusLabel(status))} (${counts.get(status) ?? 0})">${esc(label ?? counts.get(status) ?? 0)}</button>`;
  $('#consultant-rows').innerHTML = S.consultants.map(person => `<tr><td>${esc(person)}</td>
    <td>${link('open:' + person)}</td><td>${link('discussed:' + person)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No consultants</td></tr>';
  $('#tag-rows').innerHTML = [...S.tagNames].sort(byName).map(name => {
    const tag = tagDefinition(name), key = 'tag:' + name;
    return `<tr data-name="${esc(name)}"><td>${link(key, name)}</td><td class="tag-description">
      <input class="tag-description-input" type="text" autocomplete="off" aria-label="Description for ${esc(name)}"
        placeholder="Add description…" value="${esc(tag.description)}"><small role="alert"></small></td>
      <td>${link(key)}</td><td><button type="button" class="tag-attention" data-tag-rule="${esc(name)}" aria-pressed="${tag.attention}"
        aria-label="Require attention for ${esc(name)} across this book" title="Require attention across this book">!</button></td>
      <td><details class="tag-menu"><summary aria-label="Actions for ${esc(name)}">⋯</summary><div>
        <button data-tag-action="edit">Edit</button><button data-tag-action="delete">Delete</button></div></details></td></tr>`;
  }).join('') || '<tr><td colspan="5" class="muted">No tags yet</td></tr>';
}
function tagDefinition(name) {
  const descriptions = S.config.tagDescriptions ?? {};
  return { name, description: Object.hasOwn(descriptions, name) ? descriptions[name] : '', attention: S.followUpTags.has(name) };
}
async function saveTagDefinition(book, changes) {
  if (hosted) return hosted.editTag(book, changes);
  const response = await fetch(`/api/${book}/edit-tag`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes),
  });
  if (!response.ok) throw new Error((await response.json()).error || 'Could not save tag.');
}

const tagDescriptionSaves = new Set();
async function saveDescriptionOnBlur(input) {
  const description = input.value.trim();
  input.value = description;
  const errorMessage = input.nextElementSibling;
  errorMessage.textContent = '';
  if (input.readOnly || description === input.defaultValue) return;

  const book = S.book, name = input.closest('tr').dataset.name;
  const prior = { ...tagDefinition(name), description: input.defaultValue };
  input.readOnly = true;
  try {
    await saveTagDefinition(book, { prior, revised: { ...prior, description }, expected_count: null });
    if (S.book !== book) return;
    S.config.tagDescriptions = { ...S.config.tagDescriptions, [name]: description };
    input.defaultValue = description;
    const current = $(`#tag-rows tr[data-name="${CSS.escape(name)}"] .tag-description-input`);
    if (current && current !== input && current.value === current.defaultValue) {
      current.defaultValue = current.value = description;
    }
  } catch (error) {
    errorMessage.textContent = error.message;
    if (S.book === book && (!input.isConnected || S.view !== 'tags')) setStatus(error.message, true);
  } finally { input.readOnly = false; }
}
function bindTags() {
  const view = $('#view-tags'), dialog = $('#tag-editor'), form = $('#tag-form'), fields = form.elements;
  let prior, deleting, count;
  view.addEventListener('focusout', event => {
    if (!event.target.matches('.tag-description-input')) return;
    const save = saveDescriptionOnBlur(event.target);
    tagDescriptionSaves.add(save);
    save.finally(() => tagDescriptionSaves.delete(save));
  });
  view.addEventListener('keydown', event => {
    const input = event.target;
    if (!input.matches('.tag-description-input') || event.isComposing) return;
    event.stopPropagation();
    if (event.key !== 'Escape' && event.key !== 'Enter') return;
    event.preventDefault();
    if (event.key === 'Escape') input.value = input.defaultValue;
    input.blur();
  });
  document.addEventListener('click', event => {
    for (const menu of $$('.tag-menu[open]')) if (!menu.contains(event.target)) menu.open = false;
  });
  view.onclick = async event => {
    const btn = event.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-show-status')) {
      showTxns({ status: new Set([btn.dataset.showStatus]) });
      window.scrollTo(0, 0);
      return;
    }
    if (tagDescriptionSaves.size) await Promise.all(tagDescriptionSaves);
    if (!btn.isConnected || S.view !== 'tags') return;
    if (btn.hasAttribute('data-tag-rule')) return toggleTagRule(btn);
    const action = btn.dataset.tagAction;
    if (!action) return;
    const menu = btn.closest('details');
    if (menu) menu.open = false;
    const name = btn.closest('tr')?.dataset.name;
    prior = action === 'add' ? null : tagDefinition(name);
    deleting = action === 'delete';
    count = deleting ? S.rows.filter(row => row.tags.includes(name)).length : null;
    $('#tag-title').textContent = deleting ? 'Delete tag' : prior ? 'Edit tag' : 'Add tag';
    $('#tag-submit').textContent = deleting ? 'Delete tag' : prior ? 'Save' : 'Add tag';
    $('#tag-inputs').hidden = deleting;
    fields.tagLabel.required = !deleting;
    fields.tagLabel.value = prior?.name ?? '';
    fields.description.value = prior?.description ?? '';
    fields.attention.checked = prior?.attention ?? false;
    $('#tag-delete-message').hidden = !deleting;
    if (deleting) $('#tag-delete-message').textContent = `Delete “${name}” from this book? ${count} transaction${count === 1 ? '' : 's'} will lose this tag.`;
    $('#tag-error').textContent = '';
    dialog.showModal();
    (deleting ? $('#tag-cancel') : fields.tagLabel).focus();
  };
  $('#tag-cancel').onclick = () => dialog.close();
  const fieldset = form.querySelector('fieldset');
  dialog.oncancel = event => { if (fieldset.disabled) event.preventDefault(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (fieldset.disabled) return;
    const revised = deleting ? null : {name: fields.tagLabel.value.trim(), description: fields.description.value.trim(), attention: fields.attention.checked};
    if (revised && !revised.name) { $('#tag-error').textContent = 'Enter a tag name.'; fields.tagLabel.focus(); return; }
    fieldset.disabled = true;
    $('#tag-error').textContent = '';
    try {
      if (!await flushEdits()) throw new Error('Save pending transaction edits before changing tags.');
      const changes = { prior, revised, expected_count: count };
      await saveTagDefinition(S.book, changes);
      if (prior && prior.name !== revised?.name) {
        if (S.f.status.delete('tag:' + prior.name) && revised) S.f.status.add('tag:' + revised.name);
        // Old tag arrays could recreate the retired name when replayed.
        for (const stack of [undoStack, redoStack]) {
          for (let i = stack.length - 1; i >= 0; i--) {
            if (Object.values(stack[i].changes).some(({base, patch}) =>
              base.tags?.includes(prior.name) || patch.tags?.includes(prior.name))) stack.splice(i, 1);
          }
        }
        $('#toast').hidden = true;
      }
      try { await load(); renderTxnControls(); renderView(); }
      finally { dialog.close(); }
    } catch (error) {
      if (dialog.open) $('#tag-error').textContent = error.message;
      else setStatus(error.message, true);
    } finally { fieldset.disabled = false; }
  };
}

// ---------- accounts ----------
// What each account is. Feed accounts show their rows; untracked ones (tracked: false, e.g. Schwab or a credit line)
// have none, so they show the category their money lands in. A feed account that has gone quiet for longer than it
// ever has before (and at least two weeks) is flagged: its link in the aggregator may have broken.
const ACCT_KINDS = [['Bank', ['bank']], ['Spending', ['payment']], ['Investments & loans', ['investment', 'loan']]];
const fmtMonthYr = d => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
const ACCOUNT_COLS = [
  { key: 'owner', label: 'Owner' }, { key: 'aname', label: 'Account', required: true },
  { key: 'activity', label: 'Activity' }, { key: 'notes', label: 'Notes' },
];
function accountList() {
  return S.config.accounts.filter(a => S.accountScope === 'all' || (a.tracked !== false) === (S.accountScope === 'in'));
}
function renderAccounts() {
  const columns = columnLayouts.accounts.entries(ACCOUNT_COLS).filter(c => c.on);
  const accounts = accountList();
  $('#account-scope').value = S.accountScope;
  $('#account-count').textContent = countLabel(accounts.length, 'account');
  const stats = new Map(), days = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5; let newest = '';
  for (const r of S.rows) {
    if (r.missing) continue;
    (stats.get(r.account) || stats.set(r.account, []).get(r.account)).push(r.date); if (r.date > newest) newest = r.date;
  }
  for (const [k, ds] of stats) {
    ds.sort(); let gap = 0; for (let i = 1; i < ds.length; i++) gap = Math.max(gap, days(ds[i - 1], ds[i]));
    stats.set(k, { n: ds.length, first: ds[0], last: ds[ds.length - 1], gap });
  }
  const catTotal = c => S.rows.reduce((s, r) => s + (r.splits ? r.splits.filter(p => p.category === c).reduce((a, p) => a + p.amount, 0) : r.category === c ? r.amount : 0), 0);
  const head = `<thead><tr>${columns.map(({ key, label }) => `<th class="${key}">${label}${resizeHandle(key, label)}</th>`).join('')}</tr></thead>`;
  let html = '';
  for (const [label, kinds] of ACCT_KINDS) {
    const list = accounts.filter(a => kinds.includes(acctType(a.name)))
      .sort((a, b) => (a.tracked === false) - (b.tracked === false) || byName(a.name, b.name));
    if (!list.length) continue;
    html += `<h2>${label}<span class="n">${list.length}</span></h2><table>${head}<tbody>${list.map(a => {
      const st = stats.get(a.name), d = acctDigits(a.name);
      let act;
      if (a.tracked === false) {
        const v = a.category ? catTotal(a.category) : 0;
        act = `<span class="muted">Not in the feed</span>${a.category ? ` · via ${catLabel(a.category)} <span class="${numCls(v)}">${fmt2(v)}</span>` : ''}`;
      } else if (!st) act = '<span class="muted">No rows</span>';
      else {
        const quiet = days(st.last, newest), stale = !a.end && quiet >= 14 && quiet > st.gap;
        act = `${st.n.toLocaleString()} rows · ${fmtMonthYr(st.first)} – ${a.end ? `closed ${fmtMonthYr(a.end)}` : fmtDate(st.last)}`
          + (stale ? ` <span class="stale" data-tip="No rows in ${Math.round(quiet)} days, longer than this account has gone before. Its link in the feed may be broken.">quiet</span>` : '');
      }
      const go = a.tracked === false ? (a.category ? `data-cat="${esc(a.category)}"` : '') : `data-acct="${esc(a.name)}"`;
      const cells = {
        owner: CELL.owner({ owner: a.owner || 'Shared' }),
        aname: `<td class="aname">${esc(shortAcct(a.name))}${d ? ` <span class="ad">${esc(d)}</span>` : ''}</td>`,
        activity: `<td class="activity">${act}</td>`,
        notes: `<td class="notes">${esc(a.note || '') || '<span class="muted">·</span>'}</td>`,
      };
      return `<tr class="item ${go ? 'go' : ''} ${a.tracked === false ? 'untracked' : ''}" ${go}>${columns.map(c => cells[c.key]).join('')}</tr>`;
    }).join('')}</tbody></table>`;
  }
  $('#acct-list').innerHTML = html || '<div class="empty">No matching accounts.</div>';
  for (const table of $$('#acct-list table')) setupColumnWidths(table, 'accounts', columns.map(c => c.key));
  writeHash();
}
function bindAccounts() {
  $('#account-controls').innerHTML = `<select id="account-scope" aria-label="Account scope"><option value="all">All accounts</option>
    <option value="in">In the feed</option><option value="outside">Outside the feed</option></select><span class="count" id="account-count"></span>
    <div class="toolbar-end">${columnsButton()}${exportButton()}</div>`;
  $('#account-scope').onchange = e => { S.accountScope = e.target.value; renderAccounts(); };
  $('#acct-list').addEventListener('click', e => {
    const tr = e.target.closest('tr.go'); if (!tr) return;
    showTxns(tr.dataset.acct ? { accts: new Set([tr.dataset.acct]) } : { cats: new Set([tr.dataset.cat]) });
  });
}

// ---------- counterparties ----------
S.cp = { q: '', unresolved: false, range: 'ytd', from: '', to: '', sort: { key: 'net', dir: 1 } };
const cpColumns = () => [
  { key: 'name', label: S.cp.unresolved ? 'Feed merchant' : 'Counterparty', required: true },
  { key: 'net', label: 'Net flow', num: true }, { key: 'n', label: 'Transactions', num: true },
  { key: 'last', label: 'Last activity' }, { key: 'aliases', label: 'Aliases', unavailable: S.cp.unresolved },
];
function cpList() {
  const { from, to } = rangeDates(S.cp);
  const groups = new Map();
  function add(key, name, record) {
    const aliases = (record?.aliases || []).filter(a => a.toLowerCase() !== name.toLowerCase());
    const group = { key, name, record, aliases, rows: [], netCents: 0, first: '', last: '', incoming: 0, outgoing: 0 };
    groups.set(key, group);
    return group;
  }
  for (const record of S.cpById.values()) add('id:' + record.id, record.name, record);
  for (const r of S.rows) {
    if ((from && r.date < from) || (to && r.date > to)) continue;
    const g = groups.get(r.cpKey) || add(r.cpKey, r.feedMerchant, null);
    g.rows.push(r);
    g.netCents += Math.round(r.amount * 100);
    if (!g.first || r.date < g.first) g.first = r.date;
    if (r.date > g.last) g.last = r.date;
    if (r.amount < 0) g.outgoing -= r.amount;
    else g.incoming += r.amount;
  }
  return groups;
}
function renderCpControls() {
  const c = S.cp;
  $('#cp-controls').innerHTML = `<div class="seg">${['Directory', 'Unresolved'].map((label, i) =>
    `<button data-mode="${i}" class="${c.unresolved === Boolean(i) ? 'on' : ''}" aria-pressed="${c.unresolved === Boolean(i)}">${label}</button>`).join('')}</div>
    <span class="dd" id="cp-range-dd"><button class="btn" id="cp-range-btn" title="Date range"></button></span>
    <span class="count" id="cp-count"></span>
    <div class="toolbar-end">${toolbarSearch('cp-q', 'Search counterparties', c.q)}<span class="sep"></span>${columnsButton()}${exportButton()}</div>`;
  $('#cp-range-btn').onclick = () => {
    if ($('#cp-range-dd .dd-menu')) return closeMenus();
    openRangeMenu(c, $('#cp-range-dd'), () => {
      if (detail?.txn) closeDetail();
      renderCps();
      if (detail) renderDetail();
    });
  };
  $('#cp-q').oninput = e => { c.q = e.target.value; renderCps(); };
  for (const b of $$('#cp-controls [data-mode]')) b.onclick = () => {
    c.unresolved = b.dataset.mode === '1';
    if (c.unresolved && c.sort.key === 'aliases') c.sort = { key: 'name', dir: 1 };
    closeDetail(); renderCpControls(); renderCps();
  };
}
function aliasPreview(aliases, q) {
  const matches = a => q && a.toLowerCase().includes(q);
  const sorted = [...aliases.filter(matches), ...aliases.filter(a => !matches(a))];
  const names = sorted.map(a => {
    const i = q ? a.toLowerCase().indexOf(q) : -1;
    const name = i < 0 ? esc(a) : esc(a.slice(0,i)) + '<mark>' + esc(a.slice(i,i+q.length)) + '</mark>' + esc(a.slice(i+q.length));
    return `<span>${name}</span>`;
  });
  return names.length ? `<div class="alias-line"><span class="alias-preview">${names.join(' · ')}</span><button class="alias-more" hidden></button></div>` : '';
}
// Measure the rendered names because font, search highlighting and column width affect wrapping.
let aliasObserver;
function fitAliases(table) {
  aliasObserver?.disconnect();
  const header = table?.querySelector('th[data-k="aliases"]');
  if (!header) return;
  const previews = [...table.querySelectorAll('.alias-preview')];
  let lastWidth = -1;
  function fit(force = false) {
    if (!table.isConnected || !header.clientWidth || (!force && header.clientWidth === lastWidth)) return;
    lastWidth = header.clientWidth;
    for (const preview of previews) preview.nextElementSibling.hidden = true;
    const clipped = previews.filter(preview => preview.scrollHeight > preview.clientHeight + 1);
    for (const preview of clipped) {
      const badge = preview.nextElementSibling;
      badge.textContent = '+' + preview.childElementCount + ' more';
      badge.hidden = false;
      badge.style.minWidth = (String(preview.childElementCount).length + 6) + 'ch';
    }
    const counts = clipped.map(preview => {
      const bottom = preview.getBoundingClientRect().bottom + 1;
      return [...preview.children].filter(name => name.getBoundingClientRect().bottom > bottom).length;
    });
    clipped.forEach((preview,i) => {
      preview.nextElementSibling.textContent = '+' + Math.max(1,counts[i]) + ' more';
    });
  }
  aliasObserver = new ResizeObserver(() => fit());
  aliasObserver.observe(header);
  document.fonts.ready.then(() => fit(true));
}
function counterpartyView() {
  const c = S.cp, q = c.q.trim().toLowerCase(), { key, dir } = c.sort;
  const entries = [...cpList().values()];
  const all = c.unresolved ? entries.filter(g => !g.record)
    : entries.filter(g => g.record && (g.rows.length || q || c.range === 'all'));
  const groups = all.filter(g => !q || [g.name, g.record?.note, ...g.aliases, ...(g.record?.statements || []),
    ...(g.record?.statementPrefixes || [])].some(v => v?.toLowerCase().includes(q)) ||
    g.rows.some(r => [r.feedMerchant, r.description, r.category].some(v => v?.toLowerCase().includes(q))));
  const val = g => key === 'aliases' ? g.aliases.join(' ') : g[key];
  groups.sort((a,b) => (key === 'n' ? a.rows.length - b.rows.length : key === 'net' ? a.netCents - b.netCents : byName(val(a), val(b))) * dir || byName(a.name,b.name));
  return { groups, count: all.length };
}
function renderCps() {
  const c = S.cp, q = c.q.trim().toLowerCase(), { key, dir } = c.sort;
  const cols = columnLayouts.cps.entries(cpColumns()).filter(col => col.on && !col.unavailable);
  const { groups, count } = counterpartyView();
  $('#cp-range-btn').textContent = rangeLabel(c);
  $('#cp-count').textContent = c.unresolved
    ? countLabel(groups.length, 'feed name') + ' · ' + countLabel(groups.reduce((sum, g) => sum + g.rows.length, 0), 'transaction')
    : `${q ? groups.length.toLocaleString() + ' of ' : ''}${countLabel(count, 'counterparty', 'counterparties')}`;
  const showAliases = cols.some(col => col.key === 'aliases');
  $('#cp-list').innerHTML = groups.length ? `<table><thead><tr>${cols.map(({key: k, label, num}) =>
    `<th data-k="${k}" class="${num ? 'num' : ''}"><button class="cp-sort">${label}${key === k ? `<span class="dir">${dir < 0 ? '▼' : '▲'}</span>` : ''}</button>${resizeHandle(k,label)}</th>`).join('')}</tr></thead>
    <tbody>${groups.map(g => {
      const cells = {
        name: `<td><button class="cp-name">${esc(g.name)}</button></td>`,
        net: `<td class="num ${numCls(g.netCents / 100)}">${fmt2(g.netCents / 100)}</td>`,
        n: `<td class="num">${g.rows.length.toLocaleString()}</td>`,
        last: `<td class="muted date">${esc(g.last || '—')}</td>`,
        aliases: showAliases ? `<td class="aliases">${aliasPreview(g.aliases,q)}</td>` : '',
      };
      return `<tr class="item${detail?.cp === g.key ? ' inspecting-row' : ''}" data-key="${esc(g.key)}">${cols.map(col => cells[col.key]).join('')}</tr>`;
    }).join('')}</tbody></table>` :
    '<div class="empty">No matching counterparties.</div>';
  const table = $('#cp-list table');
  setupColumnWidths(table, 'cps', cols.map(c => c.key));
  fitAliases(table);
  writeHash();
}
function bindCps() {
  $('#cp-list').addEventListener('click', e => {
    const th = e.target.closest('th[data-k]');
    if (th) {
      const k = th.dataset.k, s = S.cp.sort;
      S.cp.sort = { key: k, dir: k === s.key ? -s.dir : (k === 'n' || k === 'last' ? -1 : 1) };
      return renderCps();
    }
    const row = e.target.closest('tr[data-key]');
    if (row) openDetail({ cp: row.dataset.key }, row.querySelector('.cp-name'));
  });
}

// ---------- shared inspector ----------
let detail = null, detailTrigger = null, parentScroll = 0;
let detailNoteDraft = null;
function fieldList(fields) {
  return `<dl class="detail-fields">${fields.map(([label,value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}</dl>`;
}
function counterpartyDetail(g) {
  const p = g.record;
  const rows = [...g.rows].sort((a,b) => b.date.localeCompare(a.date));
  const assigned = rows.filter(r => S.overlay[r.id]?.counterpartyId).length;
  const rules = [...(p?.statements || []).map(s => ['Exact statement', s]), ...(p?.statementPrefixes || []).map(s => ['Starts with', s])];
  if (assigned) rules.push(['Individual assignments', assigned]);
  return `<h2>${esc(g.name)}</h2>${p?.note ? `<p>${esc(p.note)}</p>` : ''}
    ${g.aliases.length ? `<h3>Aliases</h3><ul class="alias-list">${g.aliases.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
    <h3>Activity · ${esc(rangeLabel(S.cp))}</h3>${fieldList([['Transactions',rows.length],['First activity',g.first || '—'],['Last activity',g.last || '—'],
      ['Money in',fmt2(g.incoming)],['Money out',fmt2(g.outgoing)]])}<p class="detail-net">Net flow <strong class="num ${numCls(g.netCents / 100)}">${fmt2(g.netCents / 100)}</strong></p>
    ${rows.length ? `<h3>Recent transactions</h3><div class="recent-list">${rows.slice(0,8).map(r =>
      `<button data-recent="${esc(r.id)}"><time>${esc(r.date)}</time><span>${esc(r.description || r.feedMerchant || r.category)}<small>${esc(r.account)}</small></span><strong class="${numCls(r.amount)}">${esc(fmt2(r.amount))}</strong></button>`).join('')}</div>
      <button class="btn" data-show-txns>View all transactions</button>` : ''}
    ${rules.length ? `<details><summary>How transactions match</summary>${fieldList(rules)}</details>` : ''}`;
}
function transactionDetail(r) {
  const statement = (r.description || '').toLowerCase();
  let match = 'Unresolved';
  if (S.overlay[r.id]?.counterpartyId) match = 'Individual assignment';
  else if (S.cpByStatement.has(statement)) match = 'Exact statement';
  else if (S.cpByStatementPrefix.some(([prefix]) => statement.startsWith(prefix))) match = 'Statement prefix';
  else if (S.cpOf.has(r.feedMerchant.toLowerCase())) match = 'Merchant alias';
  return `<h2>${esc(r.merchant)}</h2><p class="detail-amount">${esc(fmt2(r.amount))} <small>${r.amount < 0 ? 'out' : 'in'}</small></p>
    ${r.checkImage ? '<figure class="check-preview" data-private-check>Loading check image…</figure>'
      : r.isCheck ? '<p class="muted">No check image linked.</p>' : ''}
    <dl class="detail-fields detail-edits">
      <dt><label for="detail-category">${r.splits?.length ? 'Base category' : 'Category'}</label></dt>
      <dd><select id="detail-category">${S.catNames.map(c => catOpt(c, c === r.category)).join('')}${S.catNames.includes(r.category) ? '' : catOpt(r.category, true)}</select></dd>
      ${r.splits?.length ? `<dt>Split categories</dt><dd>${r.splits.map(part => esc(part.category) + ' · ' + esc(fmt2(part.amount))).join('<br>')}</dd>` : ''}
      <dt><label for="detail-confidence">Uncertain category</label></dt><dd><input type="checkbox" id="detail-confidence" ${r.unsure ? 'checked' : ''}></dd>
      <dt>Tags</dt><dd><button type="button" class="btn detail-value" data-detail-followup aria-label="Edit tags">${esc(followUpLabels(r).join(' · ') || 'Set tags')} ▾</button></dd>
      <dt>Transaction notes</dt><dd>${detailNoteDraft === null
        ? `<button type="button" class="btn detail-value" data-edit-note aria-label="Edit transaction notes">${esc(r.notes || 'Add a note')}</button>`
        : `<textarea id="detail-note" aria-label="Transaction notes" maxlength="480" rows="4">${'\n' + esc(detailNoteDraft)}</textarea>
          <div class="detail-note-actions"><button type="button" class="btn" data-save-note>Save</button><button type="button" class="btn quiet" data-cancel-note>Cancel</button></div>`}</dd>
    </dl>
    ${fieldList([['Date',r.date],['Account',r.account],['Counterparty',r.cpKey.startsWith('id:') ? r.merchant : 'Unresolved'],
      ['Matched by', match],['Feed merchant',r.feedMerchant || 'Not provided'],['Original statement',r.description || 'Not provided']])}
    ${S.view === 'queue' ? '<button type="button" class="btn" data-jump-txn>View in Transactions</button>' : ''}`;
}
function clearDetailRows() {
  for (const tr of $$('tr.inspecting-row')) {
    tr.classList.remove('inspecting-row');
    $('.txn-toggle', tr)?.setAttribute('aria-expanded', 'false');
  }
}
let checkImageUrl = null;
function clearCheckImage() {
  if (checkImageUrl) URL.revokeObjectURL(checkImageUrl);
  checkImageUrl = null;
}
function renderDetail() {
  const pane = $('#detail-pane');
  const group = detail?.cp && cpList().get(detail.cp);
  const row = detail?.txn && S.rows[S.rowIdx.get(detail.txn)];
  if (!row && !group) { closeDetail(); return; }
  pane.hidden = false;
  document.body.classList.add('inspecting');
  clearDetailRows();
  if (detail.cp) $(`#cp-list tr[data-key="${CSS.escape(detail.cp)}"]`)?.classList.add('inspecting-row');
  else for (const tr of $$('tr[data-id="' + CSS.escape(row.id) + '"]', tblEl())) {
    tr.classList.add('inspecting-row');
    $('.txn-toggle', tr).setAttribute('aria-expanded', 'true');
  }
  $('#detail-title').textContent = row ? 'Transaction' : group.record ? 'Counterparty' : 'Unresolved feed merchant';
  const back = $('#detail-back');
  back.hidden = !(row && group);
  if (!back.hidden) back.textContent = '‹ ' + group.name;
  clearCheckImage();
  $('#detail-content').innerHTML = row ? transactionDetail(row) : counterpartyDetail(group);
  const check = $('[data-private-check]', pane);
  if (check) {
    const imageRequest = hosted ? hosted.checkImage(S.book, row.checkImage)
      : fetch('/data/' + [S.book, ...row.checkImage.split('/')].map(encodeURIComponent).join('/'))
        .then(response => {
          if (!response.ok) throw new Error('Could not load check image');
          return response.blob();
        });
    imageRequest.then(image => {
      if (!check.isConnected || pane.hidden) return;
      checkImageUrl = URL.createObjectURL(image);
      check.innerHTML = `<a href="${esc(checkImageUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Open full-size check image"><img src="${esc(checkImageUrl)}" alt="Check image"></a>`;
    }).catch(() => { check.textContent = 'Could not load check image.'; });
  }
}
function openDetail(next, trigger) {
  if (trigger) { detailTrigger = trigger; parentScroll = 0; }
  if (next.txn !== detail?.txn) detailNoteDraft = null;
  detail = next; renderDetail(); $('#detail-content').scrollTop = 0;
  $('#detail-close').focus({preventScroll:true}); writeHash();
}
function closeDetail(restore = false) {
  clearCheckImage();
  let returnFocus = detailTrigger;
  if (restore && !returnFocus?.isConnected && detail) {
    returnFocus = detail.cp ? $(`#cp-list tr[data-key="${CSS.escape(detail.cp)}"] .cp-name`)
      : $(`tr[data-id="${CSS.escape(detail.txn)}"] .txn-toggle`, tblEl());
  }
  detailNoteDraft = null;
  detail = null; $('#detail-pane').hidden = true;
  document.body.classList.remove('inspecting');
  clearDetailRows();
  if (restore && returnFocus?.isConnected) returnFocus.focus({preventScroll:true});
  detailTrigger = null;
}
function bindDetail() {
  $('#detail-close').onclick = () => { closeDetail(true); writeHash(); };
  $('#detail-back').onclick = () => {
    const txn = detail.txn;
    openDetail({cp:detail.cp});
    $('#detail-content').scrollTop = parentScroll;
    $(`[data-recent="${CSS.escape(txn)}"]`, $('#detail-content'))?.focus({preventScroll:true});
  };
  const content = $('#detail-content');
  content.oninput = e => {
    if (e.target.id === 'detail-note') detailNoteDraft = e.target.value;
  };
  content.onchange = e => {
    if (e.target.id === 'detail-category') setOverlay(detail.txn, { category: e.target.value });
    else if (e.target.id === 'detail-confidence') setOverlay(detail.txn, { unsure: e.target.checked });
    else return;
    renderView();
    document.getElementById(e.target.id)?.focus({ preventScroll: true });
  };
  content.onclick = e => {
    const id = detail?.txn;
    if (id && e.target.closest('[data-detail-followup]')) return followUpPopover(e.target.closest('button'), [id]);
    if (id && e.target.closest('[data-edit-note]')) {
      detailNoteDraft = S.rows[S.rowIdx.get(id)].notes;
      renderDetail();
      $('#detail-note').focus();
      return;
    }
    if (id && e.target.closest('[data-save-note], [data-cancel-note]')) {
      const notes = $('#detail-note').value;
      detailNoteDraft = null;
      if (e.target.closest('[data-save-note]') && notes !== S.rows[S.rowIdx.get(id)].notes) {
        setOverlay(id, { notes, noteBy: undefined });
        renderView();
      } else renderDetail();
      $('[data-edit-note]', content).focus({ preventScroll: true });
      return;
    }
    const recent = e.target.closest('[data-recent]');
    if (recent) {
      parentScroll = $('#detail-content').scrollTop;
      openDetail({cp:detail.cp,txn:recent.dataset.recent});
    } else if (e.target.closest('[data-show-txns]')) {
      const { range, from, to } = S.cp;
      showTxns({cpKey:detail.cp, range, from, to}); window.scrollTo(0, 0);
    } else if (e.target.closest('[data-jump-txn]')) {
      jumpTo(detail.txn);
    }
  };
  document.addEventListener('keydown', e => {
    if (!detail || e.key !== 'Escape' || !$('#pop').hidden || $('.dd-menu, .panel') || e.target.matches?.('input,select,textarea')) return;
    e.preventDefault(); e.stopImmediatePropagation(); closeDetail(true); writeHash();
  }, true);
}

// ---------- CSV exports ----------
function exportView(button) {
  const wasOpen = button.getAttribute('aria-expanded') === 'true';
  closeMenus();
  if (switchingBook || wasOpen) return;

  const filename = name => `daybook-${S.book}-${name}`;
  switch (S.view) {
    case 'txns':
      return downloadCsv(filename(`transactions-${exportRange(S.f)}`), [
        ['Date', 'Counterparty', 'Feed merchant', 'Statement description', 'Account', 'Owner', 'Category',
          'Amount', 'Splits', 'Notes', 'Tags and follow-ups', 'Uncertain', 'Missing from feed', 'Transaction ID'],
        ...visibleRows().map(r => [
          r.date, r.merchant, r.feedMerchant, r.description, r.account, r.owner, r.category, r.amount,
          r.splits?.length ? JSON.stringify(r.splits) : '', r.notes, followUpLabels(r).join('; '),
          r.unsure ? 'Yes' : 'No', r.missing ? 'Yes' : 'No', r.id,
        ]),
      ]);
    case 'cps':
      return downloadCsv(filename(`${S.cp.unresolved ? 'unresolved-merchants' : 'counterparties'}-${exportRange(S.cp)}`), [
        [S.cp.unresolved ? 'Feed merchant' : 'Counterparty', 'Transactions', 'Net flow', 'First activity', 'Last activity', 'Aliases', 'Notes'],
        ...counterpartyView().groups.map(g => [
          g.name, g.rows.length, g.netCents / 100, g.first, g.last, g.aliases.join('; '), g.record?.note,
        ]),
      ]);
    case 'accounts':
      return downloadCsv(filename(`accounts-${S.accountScope}`), [
        ['Account', 'Owner', 'Type', 'In the feed', 'Start date', 'Close date', 'Linked category', 'Notes'],
        ...accountList().sort((a, b) => byName(a.name, b.name)).map(a => [
          a.name, a.owner || 'Shared', acctType(a.name), a.tracked === false ? 'No' : 'Yes', a.start, a.end, a.category, a.note,
        ]),
      ]);
    case 'summary':
      if (S.sumCtx) openSummaryExport(button, filename);
  }
}

function exportRange(filter) {
  const { from, to } = rangeDates(filter);
  if (!from && !to) return 'all-dates';
  return `${from || 'start'}-to-${to || 'latest'}`;
}

function openSummaryExport(button, filename) {
  const { from, to } = rangeDates({ range: 'last-year' });
  const year = from.slice(0, 4);
  const menu = document.createElement('div');
  menu.className = 'dd-menu export-menu';
  menu.innerHTML = `<button type="button" class="btn quiet" data-summary-export="current">Current summary</button>
    <button type="button" class="btn quiet" data-summary-export="year">Last year by category (${year})</button>`;
  menu.onclick = e => {
    const choice = e.target.closest('[data-summary-export]');
    if (!choice) return;
    if (choice.dataset.summaryExport === 'year') {
      downloadCsv(filename(`categories-${year}`), annualCategoryRows(from, to));
    } else {
      const { periods: columns, exportRows } = S.sumCtx;
      const mode = { monthly: 'Monthly average', annual: 'Annualized', total: 'Total' }[S.sum.mode];
      const headings = columns.map(p => p.month ? p.s : `${p.label} (${p.s} to ${p.e}, ${mode})`);
      downloadCsv(filename('summary'), [
        ['Row type', 'Depth', 'Name', 'Included in total', ...headings],
        ...exportRows.map(([type, depth, name, included, ...amounts]) => [
          type, depth, name, included, ...amounts.map(amount => Number(amount.toFixed(2))),
        ]),
      ]);
    }
    closeMenus();
    button.focus();
  };
  button.parentElement.append(menu);
  button.setAttribute('aria-expanded', 'true');
  $('button', menu).focus();
}

function annualCategoryRows(from, to) {
  const totals = categoryCashFlow(S.rows, from, to);
  const rows = [['Year', 'Group', 'Category', 'Money in', 'Money out', 'Net']];
  const year = from.slice(0, 4);
  function visit(nodes, groups) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        const total = totals.get(node);
        if (!total) continue;
        const { inCents, outCents } = total;
        rows.push([year, groups.join(' / '), node, inCents / 100, outCents / 100, (inCents - outCents) / 100]);
        totals.delete(node);
      } else {
        visit([...(node.categories || []), ...(node.children || [])], [...groups, node.name]);
      }
    }
  }
  visit(S.config.tree, []);
  visit([...totals.keys()].sort(byName), ['Unassigned']);
  return rows;
}

// ---------- shell ----------
const VIEWS = ['txns', 'summary', 'queue', 'accounts', 'tags', 'cps'];
function setView(v) {
  if (!VIEWS.includes(v)) v = DEFAULT_VIEW;
  if (S.view !== v) closeDetail();
  S.view = v;
  for (const x of VIEWS) $('#view-' + x).hidden = v !== x;
  $('#txn-controls').hidden = v !== 'txns'; $('#txn-chips').hidden = v !== 'txns' || !activeFilterCount(); $('#sum-controls').hidden = v !== 'summary';
  $('#cp-controls').hidden = v !== 'cps';
  $('#queue-controls').hidden = v !== 'queue'; $('#queue-chips').hidden = v !== 'queue' || !activeFilterCount(S.q.f);
  $('#account-controls').hidden = v !== 'accounts';
  for (const b of $$('.tab')) b.classList.toggle('on', b.dataset.view === v);
  closeMenus(); showChrome(); measureChrome(); renderSelbar(); writeHash();
}
// scroll down hides top bar + toolbar, scroll up reveals them; table headers follow
let lastY = 0;
function showChrome() { document.body.classList.remove('chrome-hidden'); }
function measureChrome() { document.documentElement.style.setProperty('--chrome-h', $('#chrome').offsetHeight + 'px'); }
function bindChrome() {
  const chrome = $('#chrome');
  new ResizeObserver(measureChrome).observe(chrome); measureChrome();
  addEventListener('resize', () => { const p = $('.panel'); if (p) placePanel(p); });
  addEventListener('scroll', () => {
    const y = scrollY, h = chrome.offsetHeight;
    if (y <= h || y < lastY - 6) showChrome();
    else if (y > lastY + 6 && !$('.panel, .dd-menu') && $('#profile-menu').hidden && $('#pop').hidden) document.body.classList.add('chrome-hidden');
    lastY = y;
  }, { passive: true });
}
function bindProfile() {
  const trigger = $('#profile');
  const menu = $('#profile-menu');
  const theme = $('#profile-theme');
  const system = matchMedia('(prefers-color-scheme: dark)');
  const storedTheme = localStorage.getItem('theme');
  theme.value = ['light', 'dark'].includes(storedTheme) ? storedTheme : 'system';
  const applyTheme = () => {
    document.documentElement.dataset.theme = theme.value === 'system' ? (system.matches ? 'dark' : 'light') : theme.value;
  };
  theme.addEventListener('change', () => {
    localStorage.setItem('theme', theme.value);
    applyTheme();
  });
  system.addEventListener('change', applyTheme);
  applyTheme();

  const display = $('#profile-number-settings');
  const settings = [
    ['sign', 'Sign style', [['none', 'Unsigned'], ['paren', '(1,234)'], ['minus', '−1,234 / +1,234']]],
    ['mark', 'Show sign for', [['neg', 'Negative numbers'], ['pos', 'Positive numbers']]],
    ['emph', 'Use color for', [['pos', 'Positive numbers'], ['neg', 'Negative numbers'], ['both', 'Both'], ['none', 'Neither']]],
    ['palette', 'Colors', [['std', 'Green and red'], ['cb', 'Blue and orange']]]
  ];
  for (const [key, title, choices] of settings) {
    const label = document.createElement('label');
    const select = document.createElement('select');
    label.className = 'profile-setting';
    label.append(title, select);
    select.replaceChildren(...choices.map(([value, text]) => new Option(text, value)));
    select.value = PREF[key];
    select.addEventListener('change', () => {
      PREF[key] = select.value;
      localStorage.setItem('numprefs', JSON.stringify(PREF));
      applyPrefs();
      renderView();
      if (detail) renderDetail();
    });
    display.append(label);
  }
  trigger.addEventListener('click', () => {
    const open = menu.hidden;
    closeMenus();
    if (!open) return;
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
  });
  $('#profile-dd').addEventListener('focusout', event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) closeMenus();
  });
}

function init() {
  readHash();
  normalizeStatusFilter();
  $('#toolbar').addEventListener('click', e => {
    const exportControl = e.target.closest('[data-export]');
    if (exportControl) return exportView(exportControl);
    if (e.target.closest('[data-keys]')) return $('#pop').hidden ? showShortcuts() : closeMenus();
    const filters = e.target.closest('[data-filters]');
    if (filters) return filters.getAttribute('aria-expanded') === 'true' ? closeMenus() : openFilterPanel(filters);
    const button = e.target.closest('[data-columns]');
    if (!button) return;
    if (button.getAttribute('aria-expanded') === 'true') closeMenus();
    else openColsMenu(button);
  });
  for (const b of $$('.tab')) b.addEventListener('click', () => { setView(b.dataset.view); renderView(); });
  $('#summary-home').addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setView(DEFAULT_VIEW);
    renderView();
    window.scrollTo(0, 0);
  });
  $('#book').addEventListener('click', bookMenu);
  bindProfile();
  hosted?.bindProfile(() => S.books, () => S.book, closeMenus);
  if (localStorage.getItem('dense') === '1') document.body.classList.add('dense');  // descriptions shown unless hidden explicitly
  applyPrefs();
  // composedPath is captured at dispatch, so a click that re-renders its own menu still counts as inside it
  document.addEventListener('click', e => { if (!e.composedPath().some(el => el.matches?.('.dd, #pop, td.cat, td.tags, .confidence, #bulk-tags, [data-detail-followup], th.custom, [data-keys]'))) closeMenus(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('#profile-menu').hidden) {
      e.preventDefault();
      e.stopImmediatePropagation();
      $('#profile').focus();
    }
    if (e.target.closest('.cols-menu')) $('[data-columns][aria-expanded="true"]')?.focus();
    if (e.target.closest('.export-menu')) $('[data-export][aria-expanded="true"]')?.focus();
    closeMenus();
  });
  renderTxnControls(); bindTxnTable(); renderSumControls(); bindSummary(); bindQueue(); bindChrome(); bindKeys();
  bindDetail(); renderCpControls(); bindAccounts(); bindTags(); bindCps(); bindTips();
  setView(S.view); renderView();
  if (detail) { renderDetail(); writeHash(); }
}
// one shared tooltip for every [data-tip], after a short pause; it never blocks clicks
function bindTips() {
  const tip = $('#tip'); let timer, cur = null;
  const hide = () => { clearTimeout(timer); tip.hidden = true; cur = null; };
  const show = el => {
    if (el === cur) return;
    hide(); if (!el) return; cur = el;
    timer = setTimeout(() => {
      if (!el.isConnected) return;
      tip.textContent = el.dataset.tip; tip.hidden = false;
      const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
      tip.style.top = (r.bottom + 6 + h > innerHeight ? r.top - h - 6 : r.bottom + 6) + 'px';
    }, 350);
  };
  document.addEventListener('mouseover', e => show(e.target.closest('[data-tip]')));
  document.addEventListener('focusin', e => {
    if (e.target.matches('.txn-toggle:focus-visible, .ck:focus-visible')) show(e.target);
  });
  document.addEventListener('focusout', e => { if (e.target === cur) hide(); });
  document.addEventListener('mousedown', hide); addEventListener('scroll', hide, { passive: true });
}
async function initialize(connect) {
  if (connect) {
    hosted = connect();
    if (!await hosted.start(flushEdits)) return;
    addEventListener('beforeunload', event => {
      if (dirtyRows.size || saving) { event.preventDefault(); event.returnValue = ''; }
    });
  }
  $('#retry-save').onclick = flushEdits;
  await load();
  $('#chrome').hidden = false;
  init();
}
export function start(connect) {
  return initialize(connect).catch(error => {
    if (hosted) hosted.showError(error.message);
    else {
      $('#chrome').hidden = false;
      setStatus('Load failed: ' + error.message, true);
    }
    console.error(error);
  });
}
