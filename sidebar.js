/* global chrome, viewerSettings, saveSetting */
// Sidebar tabs: Contents (the table of contents, built by editor.js) and Files
// (the folder around the open document).
'use strict';

// The tab the reader chose. Contents is not offered for documents too short to
// have one, so the tab on screen can differ; see updateSidebarTabs().
let _sidebarTab = 'contents';

function buildSidebarHTML() {
  const tab = (key, label) =>
    `<button type="button" role="tab" class="side-tab" id="md-tab-${key}" data-tab="${key}" aria-controls="md-panel-${key}">${label}</button>`;
  return `
          <div id="md-side-tabs" role="tablist" aria-label="Sidebar">${tab('contents', 'Contents')}${tab('files', 'Files')}</div>
          <div id="md-panel-contents" class="side-panel" role="tabpanel" aria-labelledby="md-tab-contents"></div>
          <div id="md-panel-files" class="side-panel" role="tabpanel" aria-labelledby="md-tab-files" hidden>
            <nav id="md-files" aria-label="Files"><p class="side-empty side-loading">Loading…</p></nav>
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
  const shown = hasContents ? _sidebarTab : 'files';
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
  });
}

// ── Files ────────────────────────────────────────────────────────────────────
// The worker reads the folders (see background.js). Subfolders are read when
// they are expanded, and the whole tree again each time the tab is opened.

const FOLDER_CHEVRON = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';

let _treeRoot = null;             // starting folder of the tree on screen
let _treeLoad = 0;                // number of the latest load; older ones are dropped
const _openFolders = new Set();   // fileKey() of every expanded folder

// The same file can be written as different URLs: other escapes, and on Windows
// other letter case.
function fileKey(url) {
  let path = new URL(url).pathname;
  try { path = decodeURIComponent(path); } catch { /* name isn't UTF-8 */ }
  return /^\/[a-z]:/i.test(path) ? path.toLowerCase() : path;
}

function askForFolder(url) {
  return new Promise(resolve => {
    try {
      chrome.runtime.sendMessage({ type: 'mv-list-folder', url }, res => {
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

async function loadFileTree() {
  const load = ++_treeLoad;
  const tree = document.getElementById('md-files');
  const res = await askForFolder();
  if (load !== _treeLoad) return;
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
  tree.replaceChildren(list);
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
  const tree = document.getElementById('md-files');
  tree.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (btn) { toggleFolder(btn); return; }
    // Already open: following the link would only reload the page.
    if (e.target.closest('a[aria-current]') && !hasModifier(e)) e.preventDefault();
  });
  // Arrow keys as in a file manager. Tab and Enter work as on any page.
  tree.addEventListener('keydown', e => {
    const item = e.target.closest('a, button');
    if (!item || hasModifier(e)) return;
    const items = [...tree.querySelectorAll('a, button')];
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
        else if (expanded) to = item.parentElement.querySelector(':scope > ul :is(a, button)');
        break;
      case 'ArrowLeft':
        if (expanded === 'true') toggleFolder(item);
        else to = item.closest('ul').parentElement.querySelector(':scope > button');
        break;
      default: return;
    }
    e.preventDefault();
    if (to) to.focus();
  });
}
