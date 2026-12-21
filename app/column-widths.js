const widthStorageKey = 'daybook-column-widths';
const minColumnWidth = 36;
const maxColumnWidth = 2000;
const savedWidths = new Map();
try {
  for (const [key, width] of Object.entries(JSON.parse(localStorage.getItem(widthStorageKey)) || {})) {
    if (Number.isFinite(width) && width >= minColumnWidth && width <= maxColumnWidth) {
      savedWidths.set(key, width);
    }
  }
} catch {}

const tables = new WeakMap();

export function resizeHandle(key, label) {
  // Keys and labels are supplied by the table definitions.
  return `<span class="resize-handle" data-resize-column="${key}" tabindex="0" role="separator"
    aria-orientation="vertical" aria-label="Resize ${label}" aria-valuemin="${minColumnWidth}"
    aria-valuemax="${maxColumnWidth}" title="Drag to resize · double-click or press Enter to reset"></span>`;
}

function clearLayout(table, state) {
  state.cols?.remove();
  state.cols = null;
  state.defaults = null;
  delete table.dataset.sized;
  table.style.removeProperty('width');
}

function applyWidths(table, state, previewKey, previewWidth) {
  const overrides = state.keys.map(key => key === previewKey ? previewWidth : savedWidths.get(key));
  const customized = overrides.some(width => width !== undefined);
  if (!customized && state.cols) clearLayout(table, state);

  if (!state.defaults) {
    if (!table.getClientRects().length) return;
    state.defaults = Array.from(state.row.cells, cell => cell.getBoundingClientRect().width);
  }

  const widths = overrides.map((width, index) => width ?? state.defaults[index]);
  if (customized) {
    if (!state.cols) {
      state.cols = document.createElement('colgroup');
      state.cols.append(...widths.map(() => document.createElement('col')));
      table.prepend(state.cols);
    }
    widths.forEach((width, index) => { state.cols.children[index].style.width = `${width}px`; });
    table.dataset.sized = '';
    table.style.width = `${widths.reduce((total, width) => total + width, 0)}px`;
  }

  for (const [index, handle] of state.handles) {
    handle.setAttribute('aria-valuenow', Math.round(widths[index]));
  }
}

function persistWidths() {
  try {
    localStorage.setItem(widthStorageKey, JSON.stringify(Object.fromEntries(savedWidths)));
  } catch {}
}

export function resetColumnWidths(scope) {
  for (const key of savedWidths.keys()) {
    if (key.startsWith(scope + ':')) savedWidths.delete(key);
  }
  persistWidths();
}

function saveWidth(key, width) {
  if (width === undefined) savedWidths.delete(key);
  else savedWidths.set(key, width);
  persistWidths();
  for (const table of document.querySelectorAll('table[data-resizable]')) {
    const state = tables.get(table);
    if (state.keys.includes(key) && table.getClientRects().length) applyWidths(table, state);
  }
}

const clampWidth = width => Math.max(minColumnWidth, Math.min(maxColumnWidth, Math.round(width)));

export function setupColumnWidths(table, scope, columns, row = table?.tHead.rows[0]) {
  if (!table) return;
  const keys = columns.map(key => key === null ? null : `${scope}:${key}`);
  const handles = new Map();
  const state = { row, keys, handles, cols: null, defaults: null };
  tables.set(table, state);
  table.dataset.resizable = '';

  for (const handle of table.querySelectorAll('.resize-handle')) {
    const index = columns.indexOf(handle.dataset.resizeColumn);
    const key = keys[index];
    handles.set(index, handle);
    let drag;

    handle.onclick = e => e.stopPropagation();
    handle.ondblclick = e => {
      e.stopPropagation();
      saveWidth(key);
    };
    handle.onkeydown = e => {
      if (!['Enter', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Enter') return saveWidth(key);
      const width = row.cells[index].getBoundingClientRect().width;
      const change = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 32 : 8);
      saveWidth(key, clampWidth(width + change));
    };
    handle.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      e.preventDefault();
      handle.focus({ preventScroll: true });
      handle.setPointerCapture(e.pointerId);
      drag = { x: e.clientX + window.scrollX, width: row.cells[index].getBoundingClientRect().width };
      document.body.classList.add('resizing-column');
    };
    handle.onpointermove = e => {
      if (!drag || !handle.hasPointerCapture(e.pointerId)) return;
      const delta = e.clientX + window.scrollX - drag.x;
      if (drag.preview === undefined && Math.abs(delta) < 3) return;
      drag.preview = clampWidth(drag.width + delta);
      applyWidths(table, state, key, drag.preview);
    };
    handle.onpointerup = e => {
      if (!drag || !handle.hasPointerCapture(e.pointerId)) return;
      const width = drag.preview;
      drag = null;
      document.body.classList.remove('resizing-column');
      if (width !== undefined) saveWidth(key, width);
    };
    handle.onlostpointercapture = () => {
      if (!drag) return;
      drag = null;
      document.body.classList.remove('resizing-column');
      applyWidths(table, state);
    };
  }

  applyWidths(table, state);
}

window.addEventListener('resize', () => {
  for (const table of document.querySelectorAll('table[data-resizable]')) {
    if (!table.getClientRects().length) continue;
    const state = tables.get(table);
    clearLayout(table, state);
    applyWidths(table, state);
  }
});
