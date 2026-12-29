/* global module, askForFolder, displayPath, fileKey, folderMessage, hasModifier, makeDialog */
// Go to file (Ctrl+Shift+O): finds a Markdown file by name anywhere under the
// Files tab's starting folder. The worker finds the files (see background.js);
// matching happens here.
'use strict';

// ── Matching (pure, tested in Node) ──────────────────────────────────────────

// Lower case without accents, so "huong dan" finds "Hướng dẫn". Keeps the length
// of a composed (NFC) string, so positions still fit the original.
function foldText(s) {
  return Array.from({ length: s.length }, (_, i) => {
    const c = s[i].normalize('NFD')[0].toLowerCase()[0];
    return c === 'đ' ? 'd' : c;
  }).join('');
}

const isWordChar = c => /[\p{L}\p{N}]/u.test(c);

// How well one word of the query fits a file, or null. `marks` are the
// positions in the name to highlight.
function matchTerm(term, name, path) {
  const run = at => Array.from(term, (_, i) => at + i);
  const at = name.indexOf(term);
  if (at === 0) return { score: 100, marks: run(0) };
  for (let i = at; i !== -1; i = name.indexOf(term, i + 1)) {
    if (!isWordChar(name[i - 1])) return { score: 80, marks: run(i) };
  }
  if (at !== -1) return { score: 60, marks: run(at) };
  if (path.includes(term)) return { score: 40, marks: [] };
  // Letters in order with gaps: "rdm" finds "readme".
  const marks = [];
  let from = 0;
  for (const c of term) {
    const i = name.indexOf(c, from);
    if (i === -1) return null;
    marks.push(i);
    from = i + 1;
  }
  return { score: 20, marks };
}

// `files` are { name, dir } in their usual order. Every word must match the name
// or the folder. Returns [{ file, marks }], best first; ties keep their order.
function matchFiles(query, files) {
  const terms = foldText(query.normalize('NFC')).replace(/\\/g, '/').split(/\s+/).filter(Boolean);
  const found = [];
  for (const file of files) {
    const name = foldText(file.name);
    const path = foldText(file.dir) + name;
    const hits = terms.map(t => matchTerm(t, name, path));
    if (hits.includes(null)) continue;
    found.push({
      file,
      score: hits.reduce((sum, h) => sum + h.score, 0),
      marks: new Set(hits.flatMap(h => h.marks)),
    });
  }
  return found.sort((a, b) => b.score - a.score);
}

// ── Dialog ───────────────────────────────────────────────────────────────────

const QUICK_OPEN_SHOWN = 50;

function openQuickOpen() {
  if (document.querySelector('[aria-modal="true"]')) return;
  const returnFocus = document.activeElement;
  const here = fileKey(location.href);

  const dialog = document.createElement('div');
  dialog.id = 'md-quick-open';
  makeDialog(dialog, 'Go to file');
  dialog.innerHTML = `
    <div class="qo-box">
      <input type="text" role="combobox" aria-label="File name" aria-autocomplete="list" aria-expanded="true" aria-controls="qo-list" placeholder="Go to file…" autocomplete="off" spellcheck="false">
      <div class="qo-list" id="qo-list" role="listbox" aria-label="Files"></div>
      <p class="qo-status" role="status"></p>
    </div>`;
  const input = dialog.querySelector('input');
  const list = dialog.querySelector('.qo-list');
  const status = dialog.querySelector('.qo-status');

  let recent = [];            // URLs, newest first
  let found = null;           // the worker's answer, once it is here
  let files = [];             // { name, dir, url, key, recent }
  let active = null;          // the selected row

  function close() {
    dialog.remove();
    if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
  }

  function select(row, scroll = true) {
    if (active) active.setAttribute('aria-selected', 'false');
    active = row;
    if (row) {
      row.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', row.id);
      if (scroll) row.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  // Recent files first, then the rest, each file once.
  function collect() {
    const root = found && !found.error ? displayPath(found.root) : null;
    const byKey = new Map();
    const add = (url, name, isRecent) => {
      const key = fileKey(url);
      if (byKey.has(key)) return;
      const path = displayPath(url);
      const folder = path.slice(0, path.lastIndexOf('/') + 1);
      byKey.set(key, {
        key,
        url,
        recent: isRecent,
        name: (name || path.slice(folder.length)).normalize('NFC'),
        dir: (root && folder.startsWith(root) ? folder.slice(root.length) : folder).normalize('NFC'),
      });
    };
    recent.forEach(url => add(url, null, true));
    if (root) found.files.forEach(f => add(f.url, f.name, false));
    files = [...byKey.values()];
  }

  function render(keepSelection) {
    const query = input.value.trim();
    const matches = query ? matchFiles(query, files) : files.filter(f => f.key !== here).map(file => ({ file, marks: new Set() }));
    const selected = keepSelection && active ? active.href : null;
    const rows = matches.slice(0, QUICK_OPEN_SHOWN).map(({ file, marks }, i) => {
      const row = document.createElement('a');
      row.id = 'qo-' + i;
      row.href = file.url;
      row.tabIndex = -1;
      row.title = displayPath(file.url);
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      const cell = (cls, text) => {
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = text;
        row.append(span);
        return span;
      };
      const name = cell('qo-name', '');
      let part = null;
      [...file.name].reduce((at, c) => { // by character, so emoji stay whole
        const tag = marks.has(at) ? 'B' : 'SPAN';
        if (!part || part.tagName !== tag) { part = document.createElement(tag); name.append(part); }
        part.textContent += c;
        return at + c.length;
      }, 0);
      cell('qo-dir', file.dir.replace(/(.)\/$/, '$1'));
      if (file.key === here) cell('qo-tag', 'Open now');
      else if (file.recent) cell('qo-tag', 'Recent');
      return row;
    });
    active = null;
    list.replaceChildren(...rows);
    if (!selected) list.scrollTop = 0;
    select(rows.find(r => r.href === selected) || rows[0] || null, !!selected);

    const notes = [];
    if (!found) notes.push('Looking for files…');
    else if (found.error) notes.push(folderMessage(found.error));
    else if (!matches.length) notes.push(query ? 'No matching files.' : 'No other Markdown files here.');
    if (matches.length > rows.length) notes.push(`Showing ${rows.length} of ${matches.length}. Type to narrow the list.`);
    if (found && found.partial) notes.push("Some folders couldn't be searched, so files may be missing.");
    status.textContent = notes.join(' ');
  }

  const refresh = () => { if (dialog.isConnected) { collect(); render(true); } };
  askForFolder(undefined, 'mv-recent-files').then(res => { recent = res.files || []; refresh(); });
  askForFolder(undefined, 'mv-find-files').then(res => {
    found = res;
    if (!res.error) input.placeholder = `Go to file in ${displayPath(res.root).split('/').filter(Boolean).pop() || '/'}…`;
    refresh();
  });

  input.addEventListener('input', () => render(false));
  dialog.addEventListener('keydown', e => {
    e.stopPropagation(); // the page's shortcuts don't apply in here
    if (e.isComposing) return; // Enter and arrows belong to the input method
    const rows = [...list.children];
    const i = rows.indexOf(active);
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowDown') select(rows[(i + 1) % rows.length] || null);
    else if (e.key === 'ArrowUp') select(rows[(i - 1 + rows.length) % rows.length] || null);
    else if (e.key === 'Enter') {
      if (active && (e.ctrlKey || e.metaKey)) { window.open(active.href, '_blank', 'noopener'); close(); }
      else if (active) active.click();
    }
    // Nothing else to tab to; and don't open Chrome's bookmark manager.
    else if (e.key !== 'Tab' && !((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o')) return;
    e.preventDefault();
  });
  dialog.addEventListener('mousedown', e => { if (e.target !== input) e.preventDefault(); }); // keep focus in the field
  dialog.addEventListener('click', e => {
    if (e.target === dialog) { close(); return; }
    const row = e.target.closest('a');
    if (!row || hasModifier(e)) return;
    // Already open: following the link would only reload the page.
    if (fileKey(row.href) === here) e.preventDefault();
    setTimeout(close); // after the link has been followed
  });

  document.body.append(dialog);
  input.focus();
  render(false);
}

if (typeof module !== 'undefined' && module.exports) module.exports = { foldText, matchFiles };
