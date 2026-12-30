/* global chrome, MdNotes, MdSearch, askForFolder, checkLinks, displayPath, editorMirror, fileKey, folderMessage, frInsert, markedText, matchFiles, parseMarkdown, pickerCell, previewText, showToast, slugify, sourceHeadings, userId */
// Note links ([[Name]]) in the page: pointing them at their files, suggesting
// names in the editor, and the Links tab with the files that link to this one.
// note-names.js decides which file a link means.
'use strict';

// ── The files links can mean ─────────────────────────────────────────────────
// Every Markdown file under the Files tab's starting folder. Asked for only when
// the document has note links or one is being typed.

let _noteFiles = null;
let _noteFilesAt = 0;

function noteFiles(maxAge = Infinity) {
  if (!_noteFiles || Date.now() - _noteFilesAt > maxAge) {
    _noteFilesAt = Date.now();
    _noteFiles = askForFolder(undefined, 'mv-find-files').then(res => {
      const files = res.files || [];
      return { ...res, files, index: MdNotes.indexFiles(files, res.root) };
    });
  }
  return _noteFiles;
}

// ── In the rendered document ─────────────────────────────────────────────────

// The parser guesses that the file is in the same folder; this finds it.
async function linkNotes(container) {
  const links = [...container.querySelectorAll('a[data-note]')];
  if (!links.length) return;
  if (!links.map(pointLink(await noteFiles())).includes(false)) return;
  if (Date.now() - _noteFilesAt > 10000) links.forEach(pointLink(await noteFiles(10000))); // it may be new
}

const folderName = path => path.split('/').filter(Boolean).pop() || path;

// Returns a function that sets one link, and returns false if its file is missing.
const pointLink = notes => link => {
  if (notes.error) return true; // keep the guess
  if (_linksHidden) return true;
  // What exports use. Kept from the first time, even when empty.
  if (link.dataset.asWritten === undefined) link.dataset.asWritten = link.getAttribute('href') || '';
  const found = MdNotes.resolveNote(link.dataset.note, notes.index, location.href);
  if (!found && notes.partial) return true;
  link.classList.toggle('note-missing', !found);
  if (!found) {
    link.removeAttribute('href');
    link.title = `No Markdown file named "${link.dataset.note}" in ${folderName(displayPath(notes.root))} or its subfolders${canManageFiles() ? '. Click to create it.' : ''}`;
    return false;
  }
  link.removeAttribute('title');
  const slug = found.heading && slugify(found.heading);
  link.setAttribute('href', fileKey(found.file.url) === fileKey(location.href)
    ? '#' + (slug ? userId(slug) : '')
    : MdNotes.relativeUrl(found.file.url, location.href) + (slug ? '#' + encodeURIComponent(slug) : ''));
  return true;
};

// A PDF holds the full address of every link, which for a file on this computer
// shows where it is. So printing leaves those out, and whether notes were found.
let _linksHidden = null; // what to put back

function hideLocalLinks(container) {
  showLocalLinks();
  _linksHidden = [];
  hideLinksIn(container);
}

// Also for a diagram drawn while printing: Chrome prints in light colors, so on a
// dark system the Auto theme draws them again.
function hideLinksIn(container) {
  if (!_linksHidden) return; // not printing
  for (const a of container.querySelectorAll('a')) {
    const svg = a.namespaceURI !== 'http://www.w3.org/1999/xhtml'; // in a diagram
    const href = svg ? a.href.baseVal : a.getAttribute('href');
    if (a.dataset.note === undefined && !isLocalAddress(href)) continue;
    const link = { a, href, missing: a.classList.contains('note-missing') };
    _linksHidden.push(link);
    if (svg) {
      // The address can be in href or xlink:href, so use a plain group instead.
      link.group = document.createElementNS(a.namespaceURI, 'g');
      for (const { name, value } of a.attributes) if (!name.endsWith('href')) link.group.setAttribute(name, value);
      link.group.append(...a.childNodes);
      a.replaceWith(link.group);
    } else {
      a.removeAttribute('href');
      a.classList.remove('note-missing');
    }
  }
}

function isLocalAddress(href) {
  if (!href || href.trim().startsWith('#')) return false;
  try { return new URL(href, document.baseURI).protocol === 'file:'; } catch { return false; }
}

function showLocalLinks() {
  for (const { a, href, missing, group } of _linksHidden || []) {
    if (group) {
      a.append(...group.childNodes);
      group.replaceWith(a);
    } else {
      if (href !== null) a.setAttribute('href', href);
      a.classList.toggle('note-missing', missing);
    }
  }
  _linksHidden = null;
}

// ── Suggestions in the editor ────────────────────────────────────────────────

const NOTE_SUGGESTIONS = 8;
let _noteMenu = null; // { el, from, items, active } while it is open
let _noteMenuClosed = -1; // where the "[[" is that Escape was pressed for

// The name being typed after "[[" as { from, query }, or null.
function noteBeingTyped(ta) {
  if (ta.selectionStart !== ta.selectionEnd) return null;
  const line = ta.value.slice(ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1, ta.selectionStart);
  const m = line.match(/\[\[([^[\]|]*)$/);
  if (!m || (line.slice(0, m.index).match(/`/g) || []).length % 2) return null; // in `code`
  return { from: ta.selectionStart - m[1].length, query: m[1] };
}

function closeNoteMenu() {
  if (!_noteMenu) return;
  _noteMenu.el.remove();
  _noteMenu = null;
  const ta = document.getElementById('md-editor');
  ta.removeAttribute('aria-activedescendant');
  ta.removeAttribute('aria-controls');
}

async function updateNoteMenu(ta) {
  if (!noteBeingTyped(ta)) { _noteMenuClosed = -1; closeNoteMenu(); return; }
  const notes = await noteFiles(30000);
  const typed = noteBeingTyped(ta); // after waiting
  if (!typed || typed.from === _noteMenuClosed || document.activeElement !== ta) { closeNoteMenu(); return; }
  const here = fileKey(location.href);
  const base = notes.root ? displayPath(notes.root) : '';
  const files = notes.files.filter(f => fileKey(f.url) !== here).map(f => {
    const path = displayPath(f.url);
    return {
      url: f.url,
      name: f.name.normalize('NFC').replace(/\.[^.]+$/, ''),
      dir: path.slice(0, path.lastIndexOf('/') + 1).slice(base.length).normalize('NFC'),
    };
  });
  const items = [];
  for (const { file } of matchFiles(typed.query, files)) {
    const target = MdNotes.noteTarget(file, notes.index, location.href);
    if (target) items.push({ ...file, target });
    if (items.length === NOTE_SUGGESTIONS) break;
  }
  closeNoteMenu();
  if (!items.length) return;

  const el = document.createElement('div');
  el.id = 'md-note-menu';
  el.setAttribute('role', 'listbox');
  el.setAttribute('aria-label', 'Files to link to');
  items.forEach((item, i) => {
    const row = document.createElement('div');
    row.id = 'note-' + i;
    row.setAttribute('role', 'option');
    pickerCell(row, 'nm-name', item.name);
    if (item.dir) pickerCell(row, 'qo-dir', item.dir.replace(/\/$/, ''));
    row.addEventListener('mousedown', e => { e.preventDefault(); insertNote(ta, item); });
    el.append(row);
  });
  document.body.append(el);
  _noteMenu = { el, from: typed.from, items, active: 0 };
  ta.setAttribute('aria-controls', el.id);
  selectNote(ta, 0);
  placeNoteMenu(ta);
}

// Next to the name being typed. Typing can scroll the editor, so this is done
// again then; the menu closes when the name is scrolled out of view.
function placeNoteMenu(ta) {
  if (!_noteMenu) return;
  const { el, from } = _noteMenu;
  const { left, top, height } = caretPoint(ta, from);
  const box = ta.getBoundingClientRect();
  if (top + height < box.top || top > box.bottom) { closeNoteMenu(); return; }
  const room = document.documentElement;
  el.style.left = Math.max(8, Math.min(left, room.clientWidth - el.offsetWidth - 8)) + 'px';
  const below = top + height + 4;
  el.style.top = (below + el.offsetHeight > room.clientHeight ? top - el.offsetHeight - 4 : below) + 'px';
}

function selectNote(ta, i) {
  const rows = [..._noteMenu.el.children];
  _noteMenu.active = (i + rows.length) % rows.length;
  rows.forEach((row, k) => row.setAttribute('aria-selected', String(k === _noteMenu.active)));
  ta.setAttribute('aria-activedescendant', rows[_noteMenu.active].id);
}

function insertNote(ta, item) {
  const { from } = _noteMenu;
  const end = ta.selectionStart;
  closeNoteMenu();
  const closed = ta.value.startsWith(']]', end);
  frInsert(ta, from, end + (closed ? 2 : 0), item.target + ']]');
}

// Keys for the open menu. Returns true when the key was for it.
function noteMenuKey(e) {
  if (!_noteMenu || e.isComposing) return false;
  const { active, items } = _noteMenu;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  if (e.key === 'ArrowDown') selectNote(e.currentTarget, active + 1);
  else if (e.key === 'ArrowUp') selectNote(e.currentTarget, active - 1);
  else if (e.key === 'Enter' || e.key === 'Tab') insertNote(e.currentTarget, items[active]);
  else if (e.key === 'Escape') { _noteMenuClosed = _noteMenu.from; closeNoteMenu(); }
  else {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) closeNoteMenu();
    return false;
  }
  e.preventDefault();
  return true;
}

// Where position `pos` of the editor's text is on screen.
function caretPoint(ta, pos) {
  const mirror = editorMirror(ta);
  const mark = document.createElement('span');
  mark.textContent = '\u200b';
  mirror.append(ta.value.slice(0, pos), mark);
  document.body.append(mirror);
  const box = ta.getBoundingClientRect();
  const point = { left: box.left + mark.offsetLeft, top: box.top + mark.offsetTop - ta.scrollTop, height: mark.offsetHeight };
  mirror.remove();
  return point;
}

function setupNoteLinks(ta) {
  ta.addEventListener('input', () => updateNoteMenu(ta));
  for (const type of ['blur', 'click']) ta.addEventListener(type, closeNoteMenu);
  ta.addEventListener('scroll', () => placeNoteMenu(ta));
  document.getElementById('md-content').addEventListener('click', e => {
    const link = e.target.closest('.note-missing');
    if (link && canManageFiles()) newNote(link.dataset.note);
    else if (link) showToast(link.title);
  });
  document.getElementById('btn-links-refresh').addEventListener('click', loadLinksTab);
}

// ── Links tab ────────────────────────────────────────────────────────────────
// The worker reads the files to find the links; see "Search in files" there.

let _linksPort = null;

function loadLinksTab() {
  checkLinks();
  loadBacklinks();
}

function loadBacklinks() {
  const list = document.getElementById('md-links');
  const status = document.getElementById('md-links-status');
  if (_linksPort) _linksPort.disconnect();
  list.replaceChildren();
  status.textContent = 'Looking for links…';
  let root = '';
  let count = 0;
  const finish = text => { status.textContent = text; };
  let port;
  try {
    port = _linksPort = chrome.runtime.connect({ name: 'mv-search' });
    port.postMessage({ id: 1, links: true });
  } catch {
    finish(folderMessage('reload'));
    return;
  }
  port.onDisconnect.addListener(() => { // Chrome stopped the worker
    if (_linksPort !== port) return;
    _linksPort = null;
    finish('The search was interrupted. Use the refresh button to try again.');
  });
  port.onMessage.addListener(msg => {
    if (_linksPort !== port) return;
    if (msg.root) root = displayPath(msg.root);
    for (const hit of msg.hits || []) {
      count++;
      list.append(backlinkGroup(hit));
    }
    if (!msg.done && !msg.error) return;
    _linksPort = null;
    port.disconnect();
    if (msg.error) { finish(folderMessage(msg.error)); return; }
    finish((count ? `${count}${msg.more ? '+' : ''} ${count === 1 ? 'file links' : 'files link'} here.` : `No other file in ${folderName(root)} links here.`) +
      (msg.partial ? " Some files or folders couldn't be read." : ''));
  });
}

function backlinkGroup({ name, url, lines }) {
  const li = document.createElement('li');
  const file = document.createElement('a');
  file.className = 'bl-file';
  file.href = url;
  file.title = displayPath(url);
  file.textContent = name.replace(/\.[^.]+$/, '');
  li.append(file, ...lines.map(({ line, text, marks }) => {
    const a = document.createElement('a');
    a.className = 'bl-line';
    a.href = `${url}#mv-at=${line + 1}`;
    markedText(a, text, marks);
    return a;
  }));
  return li;
}

// Shows a source line, from 0, when a page opens from the Links tab: the block
// with its text, or else its section.
function goToLine(line) {
  const lines = currentText().replace(/\r\n?/g, '\n').split('\n');
  const tpl = document.createElement('template');
  tpl.innerHTML = parseMarkdown((lines[line] || '').trim());
  const wanted = MdSearch.simplifyQuery(tpl.content.textContent);
  const { text, nodes } = previewText(document.getElementById('md-content'));
  const [match] = MdSearch.findIn(MdSearch.simplify(text), wanted, text);
  const node = match && nodes.filter(n => n.start <= match.start).pop().node;
  const heading = sourceHeadings(lines).filter(h => h.line <= line).pop();
  const el = node ? node.parentElement.closest(TEXT_BLOCKS) : heading && document.getElementById(heading.id);
  if (el) flashBlock(el);
}

function flashBlock(el) {
  for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
  el.scrollIntoView({ behavior: 'instant', block: 'center' });
  el.classList.add('line-flash');
  el.addEventListener('animationend', () => el.classList.remove('line-flash'), { once: true });
}
