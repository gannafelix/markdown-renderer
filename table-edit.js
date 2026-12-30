/* global module, frInsert, splitTableCells */
// Table tools in the editor: a bar that shows while the caret is in a table, and
// Tab / Shift+Tab between cells. Every change also lines the columns up. The
// first half is DOM-free (tested from Node via test/table-edit.test.js).
'use strict';

// ── Core ─────────────────────────────────────────────────────────────────────

const TABLE_PREFIX = /^[ \t>]*/; // indents and quote marks
const hasPipe = line => line.replace(/`[^`\n]+`/g, '').includes('|');
const isRuler = line => {
  const cells = splitTableCells(line.replace(TABLE_PREFIX, ''));
  return cells.length > 0 && cells.every(c => /^:?-+:?$/.test(c.text));
};

// The table around position `pos`, or null. `rows` are the cells' texts, the
// header first and without the ruler (|---|); `row`, `col` and `offset` say where
// `pos` is, and `start` and `end` where the table is in `text`.
function findTable(text, pos) {
  const lineAt = p => {
    const start = text.lastIndexOf('\n', p - 1) + 1;
    const nl = text.indexOf('\n', p);
    return { start, end: nl === -1 ? text.length : nl };
  };
  const here = lineAt(pos);
  const read = l => text.slice(l.start, l.end);
  if (!hasPipe(read(here))) return null;

  const lines = [here];
  while (lines[0].start > 0) {
    const above = lineAt(lines[0].start - 1);
    if (!hasPipe(read(above))) break;
    lines.unshift(above);
  }
  // The renderer starts a table at the first line that has a ruler below it.
  const ruler = lines.findIndex((l, i) => i > 0 && isRuler(read(l)));
  const at = lines.length - 1; // the caret's line
  let first = ruler - 1;
  if (ruler === -1) { // the caret may be on the header
    const next = here.end < text.length ? lineAt(here.end + 1) : null;
    if (!next || !isRuler(read(next))) return null;
    first = at;
  }
  if (inFence(text.slice(0, lines[first].start))) return null;
  while (lines[lines.length - 1].end < text.length) {
    const below = lineAt(lines[lines.length - 1].end + 1);
    if (!hasPipe(read(below))) break;
    lines.push(below);
  }

  const table = lines.slice(first);
  const prefix = read(table[0]).match(TABLE_PREFIX)[0];
  const cells = table.map(l => {
    const skip = read(l).match(TABLE_PREFIX)[0].length;
    return splitTableCells(read(l).slice(skip)).map(c => ({ ...c, start: l.start + skip + c.start }));
  });
  const width = Math.max(...cells.map(c => c.length));
  const own = cells[at - first];
  let col = own.findIndex((c, i) => i === own.length - 1 || pos < own[i + 1].start);
  if (col === -1) col = 0;
  const cell = own[col];
  const lead = cell ? text.slice(cell.start, here.end).match(/^[ \t]*/)[0].length : 0;
  const onRuler = at - first === 1;
  return {
    start: table[0].start,
    end: table[table.length - 1].end,
    prefix,
    rows: cells.filter((_, i) => i !== 1).map(r => Array.from({ length: width }, (_, i) => (r[i] ? r[i].text : ''))),
    aligns: Array.from({ length: width }, (_, i) => {
      const c = cells[1][i] ? cells[1][i].text : '';
      if (c.length > 1 && c.startsWith(':') && c.endsWith(':')) return 'center';
      return c.startsWith(':') ? 'left' : c.endsWith(':') ? 'right' : '';
    }),
    row: Math.max(0, at - first - 1),
    col,
    offset: cell && !onRuler ? Math.min(Math.max(pos - cell.start - lead, 0), cell.text.length) : 0,
  };
}

// Whether text that ends here is inside a fenced code block.
function inFence(before) {
  let fence = null;
  for (const m of before.matchAll(/^(`{3,}|~{3,}).*$/gm)) {
    if (!fence) fence = m[1];
    else if (m[0].trim() === fence) fence = null;
  }
  return fence !== null;
}

// How many columns a text takes in a fixed-width font: 0 for combining marks,
// 2 for Chinese, Japanese, Korean and emoji.
function displayWidth(s) {
  let width = 0;
  for (const c of s) {
    if (/[\p{Mn}\p{Me}\p{Cf}]/u.test(c)) continue;
    width += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}|[\u{20000}-\u{3fffd}]/u.test(c) ? 2 : 1;
  }
  return width;
}

// Longer cells stick out, so one long text doesn't widen the whole column.
const PAD_MAX = 50;

// The table as text, and where each cell's text starts in it.
function formatTable({ rows, aligns, prefix }) {
  const widths = aligns.map((_, i) => Math.min(PAD_MAX, Math.max(3, ...rows.map(r => displayWidth(r[i])))));
  let text = '';
  const starts = [];
  rows.forEach((row, r) => {
    text += (r ? '\n' : '') + prefix + '|';
    starts.push(row.map((cell, i) => {
      const room = Math.max(0, widths[i] - displayWidth(cell));
      // An empty cell's place is at its left, whatever its alignment.
      const left = !cell ? 0 : aligns[i] === 'right' ? room : aligns[i] === 'center' ? room >> 1 : 0;
      const start = text.length + 1 + left;
      text += ' ' + ' '.repeat(left) + cell + ' '.repeat(room - left) + ' |';
      return start;
    }));
    if (r) return;
    text += '\n' + prefix + '|' + aligns.map((a, i) =>
      ` ${a === 'left' || a === 'center' ? ':' : '-'}${'-'.repeat(widths[i] - 2)}${a === 'right' || a === 'center' ? ':' : '-'} |`).join('');
  });
  return { text, starts };
}

const insertAt = (list, i, item) => [...list.slice(0, i), item, ...list.slice(i)];
const without = (list, i) => list.filter((_, k) => k !== i);
const swap = (list, i, j) => list.map((x, k) => (k === i ? list[j] : k === j ? list[i] : x));

// Each returns the changed table, or null when it can't be done here. The header
// stays in place.
const TABLE_ACTIONS = {
  'row-above': t => t.row > 0 && addRow(t, t.row),
  'row-below': t => addRow(t, t.row + 1),
  'row-up': t => t.row > 1 && { ...t, rows: swap(t.rows, t.row, t.row - 1), row: t.row - 1 },
  'row-down': t => t.row > 0 && t.row < t.rows.length - 1 && { ...t, rows: swap(t.rows, t.row, t.row + 1), row: t.row + 1 },
  'row-delete': t => t.row > 0 && { ...t, rows: without(t.rows, t.row), row: Math.min(t.row, t.rows.length - 2), offset: 0 },
  'col-left': t => addColumn(t, t.col),
  'col-right': t => addColumn(t, t.col + 1),
  'col-back': t => t.col > 0 && moveColumn(t, t.col - 1),
  'col-forward': t => t.col < t.aligns.length - 1 && moveColumn(t, t.col + 1),
  'col-delete': t => t.aligns.length > 1 && {
    ...t, rows: t.rows.map(r => without(r, t.col)), aligns: without(t.aligns, t.col), col: Math.min(t.col, t.aligns.length - 2), offset: 0,
  },
  'align-left': t => alignColumn(t, 'left'),
  'align-center': t => alignColumn(t, 'center'),
  'align-right': t => alignColumn(t, 'right'),
};

const addRow = (t, at) => ({ ...t, rows: insertAt(t.rows, at, t.aligns.map(() => '')), row: at, offset: 0 });
const addColumn = (t, at) => ({
  ...t, rows: t.rows.map(r => insertAt(r, at, '')), aligns: insertAt(t.aligns, at, ''), col: at, offset: 0,
});
const moveColumn = (t, to) => ({ ...t, rows: t.rows.map(r => swap(r, t.col, to)), aligns: swap(t.aligns, t.col, to), col: to });
// Choosing the alignment a column already has removes it.
const alignColumn = (t, align) => ({ ...t, aligns: t.aligns.map((a, i) => (i !== t.col ? a : a === align ? '' : align)) });

const tableAction = (table, name) => TABLE_ACTIONS[name](table) || null;

// The next or previous cell; past the last one, a new row. Null before the first.
function stepCell(t, back) {
  const n = t.row * t.aligns.length + t.col + (back ? -1 : 1);
  if (n < 0) return null;
  const row = Math.floor(n / t.aligns.length);
  const next = row < t.rows.length ? t : addRow(t, row);
  return { ...next, row, col: n % t.aligns.length, offset: 0 };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { findTable, formatTable, tableAction, stepCell, displayWidth };
}

// ── Editor (page only) ───────────────────────────────────────────────────────

function buildTableBarHTML() {
  const btn = (action, label, title) =>
    `<button type="button" class="fmt-btn" data-table="${action}" title="${title}" aria-label="${title}">${label}</button>`;
  const group = (name, buttons) => `<div class="fmt-group" role="group" aria-label="${name}"><span class="tb-name">${name}</span>${buttons}</div>`;
  const lines = d => `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="${d}"/></svg>`;
  const sep = '<span class="fmt-sep"></span>';
  return `
    <div id="md-table-bar" role="toolbar" aria-label="Table" hidden>
      ${group('Row', btn('row-above', '+ Above', 'Add a row above') + btn('row-below', '+ Below', 'Add a row below') +
        btn('row-up', '↑', 'Move this row up') + btn('row-down', '↓', 'Move this row down') + btn('row-delete', 'Delete', 'Delete this row'))}${sep}
      ${group('Column', btn('col-left', '+ Left', 'Add a column to the left') + btn('col-right', '+ Right', 'Add a column to the right') +
        btn('col-back', '←', 'Move this column left') + btn('col-forward', '→', 'Move this column right') + btn('col-delete', 'Delete', 'Delete this column'))}${sep}
      ${group('Align', btn('align-left', lines('M4 6h16M4 12h10M4 18h13'), 'Align this column left') +
        btn('align-center', lines('M4 6h16M7 12h10M6 18h12'), 'Center this column') +
        btn('align-right', lines('M4 6h16M10 12h10M7 18h13'), 'Align this column right'))}
    </div>`;
}

// Writes a changed table back as one step for Ctrl+Z, with the caret (or, after
// Tab, the selection) in its current cell.
function writeTable(ta, old, table, selectCell) {
  const { text, starts } = formatTable(table);
  const scroll = ta.scrollTop;
  if (ta.value.slice(old.start, old.end) !== text) frInsert(ta, old.start, old.end, text);
  const cell = old.start + starts[table.row][table.col];
  const length = table.rows[table.row][table.col].length;
  ta.setSelectionRange(cell + (selectCell ? 0 : Math.min(table.offset, length)), cell + (selectCell ? length : Math.min(table.offset, length)));
  ta.scrollTop = scroll;
  revealCaret(ta);
  updateTableBar();
}

// Scrolls the caret or the start of the selection into view. Focusing a field does
// that, but only for a bare caret.
function revealCaret(ta) {
  const { selectionStart, selectionEnd, selectionDirection } = ta;
  ta.setSelectionRange(selectionStart, selectionStart);
  ta.blur();
  ta.focus();
  ta.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
}

// Tab in a table. Returns false when the caret isn't in one.
function tabInTable(ta, back) {
  if (ta.value.slice(ta.selectionStart, ta.selectionEnd).includes('\n')) return false;
  const table = findTable(ta.value, ta.selectionStart);
  if (!table) return false;
  const next = stepCell(table, back);
  if (next) writeTable(ta, table, next, true);
  return true;
}

function updateTableBar() {
  const ta = document.getElementById('md-editor');
  const bar = document.getElementById('md-table-bar');
  const table = findTable(ta.value, ta.selectionStart);
  const appearing = bar.hidden && table;
  bar.hidden = !table;
  if (!table) return;
  bar.querySelectorAll('button').forEach(b => {
    const [kind, value] = b.dataset.table.split('-');
    b.disabled = !tableAction(table, b.dataset.table);
    if (kind === 'align') b.setAttribute('aria-pressed', String(table.aligns[table.col] === value));
  });
  // The bar takes its room from the bottom of the editor, where the caret may be.
  if (appearing && document.activeElement === ta) revealCaret(ta);
}

function setupTableTools(ta) {
  const bar = document.getElementById('md-table-bar');
  let composing = false; // an input method would be interrupted
  const update = () => { if (!composing) updateTableBar(); };
  ta.addEventListener('compositionstart', () => { composing = true; });
  ta.addEventListener('compositionend', () => { composing = false; });
  for (const type of ['keyup', 'click', 'input']) ta.addEventListener(type, update);
  bar.addEventListener('mousedown', e => e.preventDefault()); // keep the caret where it is
  bar.addEventListener('click', e => {
    const btn = e.target.closest('button');
    const table = btn && findTable(ta.value, ta.selectionStart);
    const changed = table && tableAction(table, btn.dataset.table);
    if (changed) writeTable(ta, table, changed);
  });
}

// Inserts a new table on lines of its own, with its first heading selected.
function insertTable(ta) {
  const { value, selectionStart: ss, selectionEnd: se } = ta;
  const before = value.slice(0, ss);
  const after = value.slice(se);
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const tail = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const { text, starts } = formatTable({
    prefix: '', aligns: ['', '', ''], rows: [['Header 1', 'Header 2', 'Header 3'], ['', '', ''], ['', '', '']],
  });
  frInsert(ta, ss, se, lead + text + tail);
  const start = ss + lead.length + starts[0][0];
  ta.setSelectionRange(start, start + 'Header 1'.length);
  revealCaret(ta);
  updateTableBar();
}
