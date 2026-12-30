/* global chrome, MdSearch, askForFolder, clearHighlights, currentMode, displayPath, fileKey, folderMessage, highlightSearchMatches, makePicker, openSearch, pickerCell, rawContent, showToast, sourceHeadings */
// Search in files (Ctrl+Shift+F): finds text in every Markdown file under the
// Files tab's starting folder, and goes to the match that is chosen. The worker
// reads and searches the files (see background.js).
'use strict';

// A result is a link to its file with the line in the hash. The searched text is
// not in there, since Chrome keeps addresses in its history; the page that opens
// asks the worker for it.
const LINE_HASH = /^mv-line=(\d+)$/;

// ── Dialog ───────────────────────────────────────────────────────────────────

function openFileSearch() {
  if (document.querySelector('[aria-modal="true"]')) return;
  const selected = String(window.getSelection()).trim();
  const here = fileKey(location.href);
  let port = null;
  let request = 0;       // number of the latest search; older answers are dropped
  let timer = null;
  let root = null;
  let files = 0;
  let lines = 0;
  let fresh = false;     // the list still shows the previous search

  const { dialog, input, list, status, select } = makePicker({
    id: 'md-file-search',
    label: 'Search in files',
    inputLabel: 'Text to find',
    listLabel: 'Matches',
    placeholder: 'Search in files…',
    onChoose(row, e) {
      if (fileKey(row.href) !== here) return; // follow the link
      e.preventDefault();
      const { line, query } = row.dataset;
      setTimeout(() => goToMatch(+line, query)); // once the dialog has closed
    },
    onClose() {
      clearTimeout(timer);
      if (port) port.disconnect();
    },
  });

  // Shows the files of one batch below those already there.
  function addHits(hits, query) {
    const base = displayPath(root);
    const groups = hits.map(({ name, url, total, lines: found }) => {
      const path = displayPath(url);
      const folder = path.slice(0, path.lastIndexOf('/') + 1);
      const group = document.createElement('div');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', name);
      const head = document.createElement('div');
      head.className = 'sf-file';
      head.title = path;
      pickerCell(head, 'sf-name', name);
      pickerCell(head, 'qo-dir', (folder.startsWith(base) ? folder.slice(base.length) : folder).replace(/(.)\/$/, '$1'));
      if (total > found.length) pickerCell(head, 'qo-tag', `First ${found.length} of ${total} lines`);
      if (fileKey(url) === here) pickerCell(head, 'qo-tag', 'Open now');
      group.append(head, ...found.map(hit => {
        const row = document.createElement('a');
        row.id = `sf-${files}-${hit.line}`;
        row.href = `${url}#mv-line=${hit.line + 1}`;
        row.tabIndex = -1;
        row.dataset.line = hit.line;
        row.dataset.query = query;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        pickerCell(row, 'sf-line', hit.line + 1);
        markedText(pickerCell(row, 'sf-text', ''), hit.text, hit.marks);
        return row;
      }));
      files++;
      lines += total;
      return group;
    });
    const first = !list.childElementCount;
    list.append(...groups);
    if (first) select(list.querySelector('a'));
  }

  function startOver() {
    if (!fresh) return;
    fresh = false;
    files = lines = 0;
    list.replaceChildren();
    list.classList.remove('stale');
    list.scrollTop = 0;
    select(null);
  }

  function onAnswer(msg) {
    if (msg.id !== request) return;
    if (msg.root) {
      root = msg.root;
      input.placeholder = `Search in ${displayPath(root).split('/').filter(Boolean).pop() || '/'}…`;
    }
    if (msg.hits) { startOver(); addHits(msg.hits, msg.query); }
    if (msg.error) { startOver(); status.textContent = folderMessage(msg.error); }
    if (!msg.done) return;
    startOver();
    const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
    const notes = [files ? `${count(lines, 'matching line')} in ${count(files, 'file')}.` : 'No matches.'];
    if (msg.more) notes.push('There are more files with matches. Type more to narrow the search.');
    if (msg.partial) notes.push("Some files or folders couldn't be searched.");
    status.textContent = notes.join(' ');
  }

  function search() {
    const query = input.value.trim();
    request++;
    if (!query) {
      if (port) port.postMessage({ id: request, query }); // stops the one running
      fresh = true;
      startOver();
      status.textContent = "Finds text in all Markdown files in this folder and its subfolders. Capitals and accents don't matter.";
      return;
    }
    status.textContent = 'Searching…';
    try {
      if (!port) {
        const opened = port = chrome.runtime.connect({ name: 'mv-search' });
        port.onMessage.addListener(onAnswer);
        port.onDisconnect.addListener(() => { // Chrome stopped the worker
          if (port !== opened) return;
          port = null;
          if (status.textContent === 'Searching…') status.textContent = 'The search was interrupted. Type to search again.';
        });
      }
      port.postMessage({ id: request, query });
    } catch {
      startOver();
      status.textContent = folderMessage('reload');
    }
  }

  function changed() {
    clearTimeout(timer);
    request++; // drop answers to what was typed before
    fresh = true;
    select(null); // Enter must not open a match of the previous search
    list.classList.add('stale');
    timer = setTimeout(search, input.value.trim() ? 200 : 0);
  }
  input.addEventListener('input', changed);

  const start = text => {
    if (!dialog.isConnected || input.value) return;
    input.value = text;
    input.select();
    changed();
  };
  if (selected && selected.length <= 200 && !selected.includes('\n')) start(selected);
  else askForFolder(undefined, 'mv-last-search').then(res => start(res.query || ''));
}

// Adds `text` to an element with the [start, end] ranges `marks` highlighted.
function markedText(el, text, marks) {
  let at = 0;
  for (const [start, end] of marks) {
    const b = document.createElement('b');
    b.textContent = text.slice(start, end);
    el.append(text.slice(at, start), b);
    at = end;
  }
  el.append(text.slice(at));
}

// ── Going to a match ─────────────────────────────────────────────────────────

// Called when a page opens from a result.
async function goToOpenedMatch(line) {
  const { query } = await askForFolder(undefined, 'mv-last-search');
  goToMatch(line, query || '');
}

// Shows the match of `query` on `line` (from 0) of the source, or the nearest
// one, since the text may have changed: selected in the editor, highlighted in
// the rendered document.
function goToMatch(line, query) {
  const editor = document.getElementById('md-editor');
  const editing = currentMode !== 'view';
  const source = (editing ? editor.value : currentText()).replace(/\r\n?/g, '\n');
  const wanted = MdSearch.simplifyQuery(query);
  const simple = MdSearch.simplify(source);
  const lineStarts = [0];
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  const lineOf = pos => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= pos) lo = mid; else hi = mid - 1;
    }
    return lo;
  };
  const match = MdSearch.findIn(simple, wanted, source).reduce((best, m) => {
    const away = Math.abs(lineOf(m.start) - line);
    return !best || away < best.away ? { ...m, away } : best;
  }, null);

  if (editing) {
    const start = match ? match.start : lineStarts[Math.min(line, lineStarts.length - 1)];
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(start, match ? match.end : start);
    editor.blur(); // focusing again scrolls the selection into view
    editor.focus();
    return;
  }

  const content = document.getElementById('md-content');
  if (match) {
    openSearch();
    document.getElementById('search-input').value = query;
    const shown = highlightSearchMatches(query, content, (rendered, found) =>
      MdSearch.closestMatch(rendered, found, simple, match, wanted.length));
    if (shown) return;
    closeSearch();
  }
  // Not in the rendered text: a link's address, or a diagram's source.
  const heading = sourceHeadings(source.split('\n')).filter(h => h.line <= line).pop();
  const el = heading && document.getElementById(heading.id);
  if (el) el.scrollIntoView({ behavior: 'instant', block: 'start' });
  if (match) showToast('This match is in the Markdown source. Switch to Edit to see it.');
}
