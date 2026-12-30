/* global chrome, viewerSettings, saveSetting, loadLinksTab, openFileSearch, openQuickOpen */
// Sidebar tabs: Contents (the table of contents, built by editor.js), Files (the
// folder around the open document), and Links (its broken links, and the
// files that link to it; see link-check.js and note-links.js).
'use strict';

// The tab the reader chose. Contents is not offered for documents too short to
// have one, so the tab on screen can differ; see updateSidebarTabs().
let _sidebarTab = 'contents';

function buildSidebarHTML() {
  const tab = (key, label) =>
    `<button type="button" role="tab" class="side-tab" id="md-tab-${key}" data-tab="${key}" aria-controls="md-panel-${key}">${label}</button>`;
  const icon = d => `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  return `
          <div id="md-side-tabs" role="tablist" aria-label="Sidebar">${tab('contents', 'Contents')}${tab('files', 'Files')}${tab('links', 'Links')}</div>
          <div id="md-panel-contents" class="side-panel" role="tabpanel" aria-labelledby="md-tab-contents"></div>
          <div id="md-panel-files" class="side-panel" role="tabpanel" aria-labelledby="md-tab-files" hidden>
            <div id="md-files-bar" class="side-bar">
              <span id="md-files-root"></span>
              <button type="button" id="btn-files-new" title="New file" aria-label="New file" hidden>${icon('<path d="M12 5v14"/><path d="M5 12h14"/>')}</button>
              <button type="button" id="btn-files-find" title="Go to file — Ctrl+Shift+O" aria-label="Go to file">${icon('<path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9z"/><path d="M13 3v7h7"/>')}</button>
              <button type="button" id="btn-files-search" title="Search in files — Ctrl+Shift+F" aria-label="Search in files">${icon('<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>')}</button>
              <button type="button" id="btn-files-up" aria-disabled="true" title="Up one folder" aria-label="Up one folder">${icon('<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>')}</button>
              <button type="button" id="btn-files-refresh" title="Refresh files" aria-label="Refresh files">${icon('<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>')}</button>
            </div>
            <p id="md-files-status" class="side-empty" role="status"></p>
            <nav id="md-files" aria-label="Files"></nav>
          </div>
          <div id="md-panel-links" class="side-panel" role="tabpanel" aria-labelledby="md-tab-links" hidden>
            <div class="side-bar">
              <p id="md-broken-status" role="status"></p>
              <button type="button" id="btn-links-refresh" title="Check links again" aria-label="Check links again">${icon('<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>')}</button>
            </div>
            <div class="links-lists">
              <ul id="md-broken" aria-label="Broken links in this file"></ul>
              <p id="md-links-status" role="status"></p>
              <ul id="md-links" aria-label="Files that link here"></ul>
            </div>
          </div>`;
}

function setupSidebar() {
  _sidebarTab = viewerSettings.sidebarTab;
  const list = document.getElementById('md-side-tabs');
  list.addEventListener('click', e => {
    const tab = e.target.closest('.side-tab');
    if (tab) chooseSidebarTab(tab.dataset.tab);
  });
  list.addEventListener('keydown', e => {
    if (hasModifier(e)) return; // Alt+Left is the browser's Back
    const tabs = [...list.querySelectorAll('.side-tab:not([hidden])')];
    const i = tabs.indexOf(document.activeElement);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (i === -1 || to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    chooseSidebarTab(next.dataset.tab);
    next.focus();
  });
  setupFileTree();
}

const hasModifier = e => e.altKey || e.ctrlKey || e.metaKey || e.shiftKey;

function chooseSidebarTab(key) {
  if (key === _sidebarTab) return;
  _sidebarTab = key;
  saveSetting('sidebarTab', key);
  updateSidebarTabs();
}

// Shows the chosen tab. Called after every table of contents rebuild too, since
// editing can add the first headings or remove the last ones.
function updateSidebarTabs() {
  const hasContents = !!document.getElementById('md-toc');
  const shown = _sidebarTab === 'contents' && !hasContents ? 'files' : _sidebarTab;
  document.querySelectorAll('#md-side-tabs .side-tab').forEach(tab => {
    const key = tab.dataset.tab;
    const on = key === shown;
    tab.hidden = key === 'contents' && !hasContents;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    const panel = document.getElementById('md-panel-' + key);
    const opening = on && panel.hidden;
    panel.hidden = !on;
    // Only on opening: this also runs on every preview update.
    if (key === 'files' && opening) loadFileTree();
    if (key === 'links' && opening) loadLinksTab();
  });
}

// ── Files ────────────────────────────────────────────────────────────────────
// The worker reads the folders (see background.js). Subfolders are read when
// they are expanded, and the whole tree again each time the tab is opened, on
// Refresh, and on Up, which moves the starting folder.

const FOLDER_CHEVRON = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';

let _treeRoot = null;             // starting folder of the tree on screen
let _treeLoad = 0;                // number of the latest load; older ones are dropped
const _openFolders = new Set();   // fileKey() of every expanded folder

const { fileKey } = globalThis.MdNotes;

// A folder or file as people write it: "C:/docs/", "//server/share/".
function displayPath(url) {
  const { host, pathname } = new URL(url);
  let path = pathname;
  try { path = decodeURIComponent(path); } catch { /* name isn't UTF-8 */ }
  if (host) return '//' + host + path;
  return /^\/[a-z]:/i.test(path) ? path.slice(1) : path;
}

function askForFolder(url, type = 'mv-list-folder', more = {}) {
  return new Promise(resolve => {
    try {
      chrome.runtime.sendMessage({ ...more, type, url }, res => {
        resolve(chrome.runtime.lastError || !res ? { error: 'failed' } : res);
      });
    } catch {
      resolve({ error: 'reload' }); // the extension was updated under this page
    }
  });
}

function folderMessage(error) {
  if (error === 'unreadable') return "This folder can't be opened. It may have been moved, or you may not have access to it.";
  if (error === 'reload') return 'The extension was updated. Reload this page to see your files.';
  return "Files can't be listed here.";
}

function sideNote(text) {
  const p = document.createElement('p');
  p.className = 'side-empty';
  p.textContent = text;
  return p;
}

// Opens the menu of a row; see manage-files.js. The keyboard has the menu key.
function rowMenuButton(name) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'row-menu';
  btn.tabIndex = -1;
  btn.textContent = '⋯';
  btn.setAttribute('aria-label', `Actions for ${name}`);
  return btn;
}

// Contents of one folder, with its expanded subfolders already filled in.
async function buildFolder(res) {
  if (res.error) return sideNote(folderMessage(res.error));
  if (!res.entries.length) return sideNote('No Markdown files here.');
  const here = fileKey(location.href);
  const ul = document.createElement('ul');
  ul.append(...await Promise.all(res.entries.map(async entry => {
    const li = document.createElement('li');
    const item = document.createElement(entry.dir ? 'button' : 'a');
    const name = document.createElement('span');
    name.textContent = entry.name;
    item.title = entry.name; // long names are cut off
    item.classList.add('tree-item');
    if (canManageFiles()) li.append(rowMenuButton(entry.name)); // before the item: what follows a folder is its list
    item.append(name);
    li.append(item);
    if (entry.dir) {
      const open = _openFolders.has(fileKey(entry.url));
      item.type = 'button';
      item.dataset.url = entry.url;
      item.setAttribute('aria-expanded', String(open));
      item.insertAdjacentHTML('afterbegin', FOLDER_CHEVRON);
      if (open) li.append(await buildFolder(await askForFolder(entry.url)));
    } else {
      item.href = entry.url;
      if (fileKey(entry.url) === here) item.setAttribute('aria-current', 'page');
    }
    return li;
  })));
  return ul;
}

// Names the starting folder above the tree. A drive or "/" has no name of its
// own, so its path is used.
function showTreeRoot(res) {
  const path = displayPath(res.root);
  const label = document.getElementById('md-files-root');
  label.textContent = path.split('/').filter(Boolean).pop() || path;
  label.title = path;
  // Not `disabled`, which would drop keyboard focus on reaching the top.
  document.getElementById('btn-files-up').setAttribute('aria-disabled', String(!res.canGoUp));
}

async function loadFileTree(up = false) {
  const load = ++_treeLoad;
  const tree = document.getElementById('md-files');
  const status = document.getElementById('md-files-status');
  status.textContent = '';
  let done = false;
  setTimeout(() => { if (load === _treeLoad && !done) status.textContent = 'Loading…'; }, 400);
  const res = await askForFolder(undefined, up ? 'mv-folder-up' : undefined);
  if (load !== _treeLoad) return;
  if (up && res.error) { // keep the tree that is there
    done = true;
    status.textContent = res.error === 'reload' ? folderMessage('reload') : "The folder above can't be opened.";
    return;
  }
  const moved = !res.error && res.root !== _treeRoot;
  if (moved) {
    _treeRoot = res.root;
    // Expand the folders between the starting folder and this file.
    const root = fileKey(res.root);
    let dir = fileKey(location.href).replace(/[^/]*$/, '');
    while (dir.length > root.length) {
      _openFolders.add(dir);
      dir = dir.replace(/[^/]*\/$/, '');
    }
  }
  const list = await buildFolder(res);
  if (load !== _treeLoad) return;
  done = true;
  status.textContent = '';
  tree.replaceChildren(list);
  if (!res.error) showTreeRoot(res);
  // Folders opened or closed while this was loading.
  tree.querySelectorAll('button.tree-item').forEach(btn => {
    const open = btn.getAttribute('aria-expanded') === 'true';
    if (open !== _openFolders.has(fileKey(btn.dataset.url))) toggleFolder(btn);
  });
  if (moved) {
    const current = tree.querySelector('[aria-current]');
    if (current) {
      const t = tree.getBoundingClientRect();
      const c = current.getBoundingClientRect();
      tree.scrollTop += c.top - t.top - (t.height - c.height) / 2;
    }
  }
}

async function toggleFolder(btn) {
  const key = fileKey(btn.dataset.url);
  const isOpen = () => btn.getAttribute('aria-expanded') === 'true';
  btn.setAttribute('aria-expanded', String(!isOpen()));
  while (btn.nextSibling) btn.nextSibling.remove();
  if (!isOpen()) { _openFolders.delete(key); return; }
  _openFolders.add(key);
  const loading = sideNote('Loading…');
  loading.classList.add('side-loading');
  btn.after(loading);
  const list = await buildFolder(await askForFolder(btn.dataset.url));
  // Unless it was closed, or closed and opened again, in the meantime.
  if (loading.isConnected) loading.replaceWith(list);
}

function setupFileTree() {
  document.getElementById('btn-files-find').addEventListener('click', openQuickOpen);
  document.getElementById('btn-files-search').addEventListener('click', openFileSearch);
  document.getElementById('btn-files-refresh').addEventListener('click', () => loadFileTree());
  document.getElementById('btn-files-up').addEventListener('click', e => {
    if (e.currentTarget.getAttribute('aria-disabled') === 'false') loadFileTree(true);
  });
  const tree = document.getElementById('md-files');
  tree.addEventListener('click', e => {
    const btn = e.target.closest('button.tree-item');
    if (btn) { toggleFolder(btn); return; }
    // Already open: following the link would only reload the page.
    if (e.target.closest('a[aria-current]') && !hasModifier(e)) e.preventDefault();
  });
  // Arrow keys as in a file manager. Tab and Enter work as on any page.
  tree.addEventListener('keydown', e => {
    const item = e.target.closest('.tree-item');
    if (!item || hasModifier(e)) return;
    const items = [...tree.querySelectorAll('.tree-item')];
    const i = items.indexOf(item);
    const expanded = item.getAttribute('aria-expanded'); // null for a file
    let to;
    switch (e.key) {
      case 'ArrowDown': to = items[i + 1]; break;
      case 'ArrowUp':   to = items[i - 1]; break;
      case 'Home':      to = items[0]; break;
      case 'End':       to = items[items.length - 1]; break;
      case 'ArrowRight':
        if (expanded === 'false') toggleFolder(item);
        else if (expanded) to = item.parentElement.querySelector(':scope > ul .tree-item');
        break;
      case 'ArrowLeft':
        if (expanded === 'true') toggleFolder(item);
        else to = item.closest('ul').parentElement.querySelector(':scope > .tree-item');
        break;
      default: return;
    }
    e.preventDefault();
    if (to) to.focus();
  });
}
