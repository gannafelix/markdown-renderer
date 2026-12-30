/* global MdFileNames, MdNotes, _docFolder, _noteFiles, askForFolder, displayPath, fileKey, folderName, isDirty, linkNotes, loadFileTree, loadLinksTab, makeDialog, noteFiles, showToast, trapTab */
// Creating, renaming and removing Markdown files from the Files tab, and creating
// the file of a [[note link]] that has none.
//
// Chrome lets a page change files only after the user picked a folder for it. That
// is asked for once per opened page, and never stored: every file:// page shares one
// storage, so any local HTML file could pick the access up from there.
'use strict';

const canManageFiles = () => typeof window.showDirectoryPicker === 'function';
const TRASH = '.trash';

// ── The folder the user allowed ──────────────────────────────────────────────

let _allowed = null; // { handle, url }

const inFolder = (url, folder) => fileKey(url).startsWith(fileKey(folder));
const urlOf = (folder, ...parts) => new URL(parts.map(encodeURIComponent).join('/'), folder).href;

// The names of the folders from `folder` down to `url`, itself a folder.
function stepsTo(url, folder) {
  const parts = u => new URL(u).pathname.split('/').filter(Boolean).map(decodeURIComponent);
  return parts(url).slice(parts(folder).length);
}

async function openFolder(url, create = false) {
  let dir = _allowed.handle;
  for (const name of stepsTo(url, _allowed.url)) dir = await dir.getDirectoryHandle(name, { create });
  return dir;
}

// The folder chosen for pasted images will do too.
function useDocFolder() {
  if (!_allowed && _docFolder) _allowed = { handle: _docFolder, url: new URL('.', location.href).href };
}

// Makes sure the folder `needed` can be changed, asking for `root` if not. Must be
// called right after a click. Throws an Error to show.
async function allowFolder(needed, root) {
  useDocFolder();
  if (_allowed && inFolder(needed, _allowed.url)) return;
  let handle;
  try {
    handle = await window.showDirectoryPicker({ id: 'md-files', mode: 'readwrite' });
  } catch (e) {
    if (e.name !== 'AbortError') throw e;
    throw new Error("No folder was chosen. Chrome doesn't allow some folders, such as Documents or Downloads themselves; a folder inside them works.");
  }
  // Chrome doesn't tell where the picked folder is. Any folder from `needed` up to
  // `root` will do; a file put into it shows which one it is, if any.
  const probe = `mv-check-${crypto.randomUUID()}.tmp`;
  await handle.getFileHandle(probe, { create: true });
  let found = null;
  try {
    for (let url = needed; inFolder(url, root); url = new URL('..', url).href) {
      const { files } = await askForFolder(undefined, 'mv-check-files', { targets: [{ url: urlOf(url, probe) }] });
      if (files && files[0].state === 'found') { found = url; break; }
      if (new URL('..', url).href === url) break;
    }
  } finally {
    await handle.removeEntry(probe).catch(() => {});
  }
  if (!found) throw new Error(`That isn't the folder “${folderName(displayPath(root))}”. Nothing was changed there.`);
  _allowed = { handle, url: found };
}

// Whether a file or folder has this name.
async function isTaken(dir, name) {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch (e) {
    if (e.name === 'NotFoundError') return false;
    if (e.name === 'TypeMismatchError') return true; // a folder
    throw e;
  }
}

async function writeFile(handle, data) {
  const out = await handle.createWritable();
  await out.write(data);
  await out.close();
}

// Copies a file under a new name, checks the copy, and removes the original. Never
// replaces a file.
async function moveFile(fromDir, name, toDir, newName) {
  if (await isTaken(toDir, newName)) throw new Error(`“${newName}” already exists.`);
  const data = await (await (await fromDir.getFileHandle(name)).getFile()).arrayBuffer();
  const copy = await toDir.getFileHandle(newName, { create: true });
  try {
    await writeFile(copy, data);
    const written = new Uint8Array(await (await copy.getFile()).arrayBuffer());
    const wanted = new Uint8Array(data);
    if (written.length !== wanted.length || written.some((b, i) => b !== wanted[i])) throw new Error("The copy isn't complete.");
    await fromDir.removeEntry(name);
  } catch (e) {
    await toDir.removeEntry(newName).catch(() => {});
    throw e;
  }
}

// ── Dialog ───────────────────────────────────────────────────────────────────

// Asks before a change. `run(value, button name)` does it, and returns or throws
// what is wrong, which is shown; otherwise the dialog closes. `parts` are
// elements or strings for paragraphs.
function askForChange({ title, parts, value, buttons, run }) {
  if (document.querySelector('[aria-modal="true"]')) return null;
  const returnFocus = document.activeElement;
  const dialog = document.createElement('div');
  dialog.id = 'md-file-dialog';
  makeDialog(dialog, title);
  const box = document.createElement('form');
  box.className = 'qo-box if-box';
  box.append(Object.assign(document.createElement('h2'), { textContent: title }));
  let input = null;
  if (value !== undefined) {
    input = Object.assign(document.createElement('input'), { type: 'text', value, autocomplete: 'off', spellcheck: false });
    input.setAttribute('aria-label', 'Name');
    input.addEventListener('input', () => { error.textContent = ''; });
    box.append(input);
  }
  box.append(...parts.map(p => (typeof p === 'string' ? Object.assign(document.createElement('p'), { textContent: p }) : p)));
  const error = document.createElement('p');
  error.className = 'if-error';
  error.setAttribute('role', 'alert');
  const row = document.createElement('div');
  row.className = 'if-buttons';
  const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Cancel' });
  // Enter presses the last one.
  const actions = buttons.map((text, i) => Object.assign(document.createElement('button'), {
    type: i === buttons.length - 1 ? 'submit' : 'button', textContent: text, className: i === buttons.length - 1 ? 'if-choose' : '',
  }));
  row.append(cancel, ...actions);
  box.append(error, row);
  dialog.append(box);

  let busy = false;
  const close = () => {
    if (busy) return;
    dialog.remove();
    if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
  };
  async function go(text) {
    if (busy) return;
    busy = true;
    error.textContent = '';
    actions.forEach(b => { b.disabled = true; });
    let problem;
    try { problem = await run(input && input.value, text); } catch (e) {
      problem = e.message;
      if (e.name === 'NotAllowedError') _allowed = _docFolder = null; // access withdrawn: ask again
    }
    busy = false;
    actions.forEach(b => { b.disabled = false; });
    if (!problem) { close(); return; }
    error.textContent = problem;
    (input || actions[actions.length - 1]).focus();
  }
  box.addEventListener('submit', e => { e.preventDefault(); go(buttons[buttons.length - 1]); });
  actions.slice(0, -1).forEach(b => b.addEventListener('click', () => go(b.textContent)));
  cancel.addEventListener('click', close);
  dialog.addEventListener('keydown', e => {
    e.stopPropagation(); // the page's shortcuts don't apply in here
    if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); close(); }
    else if (e.key === 'Tab' && !input) trapTab(e, dialog);
  });
  dialog.addEventListener('mousedown', e => { if (e.target === dialog) e.preventDefault(); });
  document.body.append(dialog);
  if (input) {
    input.focus();
    input.setSelectionRange(value.lastIndexOf('/') + 1, value.length);
  } else {
    actions[actions.length - 1].focus();
  }
  return dialog;
}

// Said before Chrome's own windows open.
function permissionNote(needed, root) {
  useDocFolder();
  if (_allowed && inFolder(needed, _allowed.url)) return [];
  return [`Chrome will ask for permission: choose the folder “${folderName(displayPath(root))}” (${displayPath(root)}), then allow changes. It asks again after you open another file.`];
}

// The Files tab's starting folder, or null after saying why not.
async function manageRoot() {
  const res = await askForFolder();
  if (res.root) return res.root;
  showToast("This folder can't be opened");
  return null;
}

// Everything on screen that shows which files there are.
function filesChanged() {
  _noteFiles = null;
  if (!document.getElementById('md-panel-files').hidden) loadFileTree();
  if (!document.getElementById('md-panel-links').hidden) loadLinksTab();
  linkNotes(document.getElementById('md-content'));
}

// ── Create ───────────────────────────────────────────────────────────────────

async function newFile(folder, name = '') {
  const root = await manageRoot();
  if (!root) return;
  const base = folder && inFolder(folder, root) ? folder : root;
  askForChange({
    title: `New file in ${folderName(displayPath(base))}`,
    value: name,
    parts: ['Use / to put it in a folder, as in ideas/new note.', ...permissionNote(base, root)],
    buttons: ['Create', 'Create and open'],
    async run(typed, button) {
      const wanted = MdFileNames.readName(typed);
      if (wanted.error) return wanted.error;
      await allowFolder(base, root);
      let dir = await openFolder(base);
      for (const part of wanted.parts) dir = await dir.getDirectoryHandle(part, { create: true });
      if (await isTaken(dir, wanted.name)) return `“${wanted.name}” already exists.`;
      const title = MdFileNames.withoutExt(wanted.name);
      await writeFile(await dir.getFileHandle(wanted.name, { create: true }), `# ${title}\n\n`);
      if (button === 'Create') {
        showToast(`Created ${wanted.name}`);
        filesChanged();
      } else {
        location.href = urlOf(base, ...wanted.parts, wanted.name) + '#mv-edit';
      }
      return null;
    },
  });
}

// For a note link whose file doesn't exist: in the document's folder, or for
// [[folder/name]] from the starting folder.
async function newNote(target) {
  const root = await manageRoot();
  if (!root) return;
  const path = target.split('#')[0].trim().replace(/\\/g, '/');
  const own = new URL('.', location.href).href;
  const relative = /^\.\.?\//.test(path);
  const url = new URL(path.split('/').map(p => (/^\.\.?$/.test(p) ? p : encodeURIComponent(p))).join('/'), relative || !path.includes('/') ? own : root).href;
  const folder = [own, root].find(f => inFolder(url, f));
  if (!folder) { showToast('This note would be outside the starting folder'); return; }
  newFile(folder, [...stepsTo(new URL('.', url).href, folder), decodeURIComponent(url.split('/').pop())].join('/'));
}

// ── Rename ───────────────────────────────────────────────────────────────────

const isOpenFile = url => fileKey(url) === fileKey(location.href);

async function renameFile(url) {
  if (isDirty()) { showToast('Save your changes first'); return; } // links in it may change too
  const root = await manageRoot();
  if (!root) return;
  const folder = new URL('.', url).href;
  const old = decodeURIComponent(url.split('/').pop());

  const update = document.createElement('label');
  update.className = 'if-check';
  const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: true, disabled: true });
  const text = document.createElement('span');
  text.textContent = 'Looking for links to this file…';
  update.append(box, text);
  const linking = askForFolder(url, 'mv-links-to').then(res => {
    const files = res.files || [];
    box.disabled = !files.length;
    box.checked = !!files.length;
    text.textContent = !files.length ? 'No links to this file were found.' : `Update the links to it in ${files.length === 1 ? '1 file' : files.length + ' files'}`;
    if (res.error || res.partial) text.textContent += " Some files couldn't be read.";
    return files;
  });

  askForChange({
    title: `Rename ${old}`,
    value: MdFileNames.withoutExt(old),
    parts: [update, ...permissionNote(root, root)],
    buttons: ['Rename'],
    async run(typed) {
      const wanted = MdFileNames.readName(typed, { folders: false });
      if (wanted.error) return wanted.error;
      // The extension stays unless another one was typed.
      const ext = old.slice(MdFileNames.withoutExt(old).length);
      const name = MdFileNames.withoutExt(typed.trim()) === typed.trim() ? MdFileNames.withoutExt(wanted.name) + ext : wanted.name;
      if (name === old) return null;
      const linkedFrom = await linking;
      const { files, index } = await noteFiles(0);
      await allowFolder(linkedFrom.length && box.checked ? root : folder, root);
      const dir = await openFolder(folder);
      const newUrl = urlOf(folder, name);
      if (fileKey(newUrl) === fileKey(url)) { // only letter case differs: Windows sees one name
        const between = `mv-rename-${crypto.randomUUID()}.md`;
        await moveFile(dir, old, dir, between);
        await moveFile(dir, between, dir, name);
      } else {
        await moveFile(dir, old, dir, name);
      }
      let failed = 0;
      if (box.checked) {
        const file = { name, url: newUrl };
        const newIndex = MdNotes.indexFiles(files.map(f => (fileKey(f.url) === fileKey(url) ? file : f)), root);
        for (const from of linkedFrom) {
          const self = fileKey(from) === fileKey(url);
          await updateLinks(self ? newUrl : from, source => MdFileNames.retargetLinks(source, from, url, file, index, newIndex)).catch(() => { failed++; });
        }
      }
      if (failed) window.alert(`The file was renamed, but the links in ${failed} ${failed === 1 ? 'file' : 'files'} couldn't be updated. The Links tab shows them as broken.`);
      if (isOpenFile(url)) { location.replace(newUrl); return null; }
      showToast(`Renamed to ${name}`);
      filesChanged();
      return null;
    },
  });
}

// Changes the text of a file, keeping its line endings. A file that isn't UTF-8
// throws, rather than being damaged.
async function updateLinks(url, change) {
  const dir = await openFolder(new URL('.', url).href);
  const handle = await dir.getFileHandle(decodeURIComponent(url.split('/').pop()));
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await (await handle.getFile()).arrayBuffer());
  const text = change(source);
  if (text !== source) await writeFile(handle, text);
}

// ── Remove ───────────────────────────────────────────────────────────────────

// Chrome can't use the Recycle Bin, and deleting would be final, so the file is
// moved to a hidden folder the user can look into.
async function removeFile(url) {
  const root = await manageRoot();
  if (!root) return;
  const folder = new URL('.', url).href;
  const name = decodeURIComponent(url.split('/').pop());
  askForChange({
    title: `Remove ${name}?`,
    parts: [`It is moved to the folder “${TRASH}” in ${folderName(displayPath(root))}, not to the Recycle Bin. To get it back, move it out of there.`, ...permissionNote(root, root)],
    buttons: ['Remove'],
    async run() {
      await allowFolder(root, root);
      const trash = await _allowed.handle.getDirectoryHandle(TRASH, { create: true });
      for (const free of MdFileNames.freeNames(name)) {
        if (await isTaken(trash, free)) continue;
        await moveFile(await openFolder(folder), name, trash, free);
        break;
      }
      showToast(isOpenFile(url) ? `Moved to ${TRASH}. This page still shows it.` : `Moved ${name} to ${TRASH}`);
      filesChanged();
      return null;
    },
  });
}

// ── Menu in the Files tab ────────────────────────────────────────────────────

function closeFileMenu() {
  const menu = document.getElementById('md-file-menu');
  if (menu) menu.remove();
}

// For a row of the tree: a file (link) or folder (button).
function openFileMenu(item, x, y) {
  closeFileMenu();
  const isFolder = item.tagName === 'BUTTON';
  const url = isFolder ? item.dataset.url : item.href;
  const folder = isFolder ? url : new URL('.', url).href;
  const actions = [['New file here…', () => newFile(folder)]];
  if (!isFolder) actions.push(['Rename…', () => renameFile(url), 'F2'], ['Remove…', () => removeFile(url), 'Delete']);
  const menu = document.createElement('div');
  menu.id = 'md-file-menu';
  menu.className = 'pop-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', item.title);
  for (const [text, run, key] of actions) {
    const btn = Object.assign(document.createElement('button'), { type: 'button', tabIndex: -1, textContent: text });
    btn.setAttribute('role', 'menuitem');
    if (key) btn.append(Object.assign(document.createElement('kbd'), { textContent: key }));
    btn.addEventListener('click', () => { closeFileMenu(); item.focus(); run(); });
    menu.append(btn);
  }
  menu.addEventListener('keydown', e => {
    const items = [...menu.children];
    const i = items.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) items[(to + items.length) % items.length].focus();
    else if (e.key === 'Escape' || e.key === 'Tab') { closeFileMenu(); item.focus(); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  document.body.append(menu);
  menu.style.left = Math.max(8, Math.min(x, document.documentElement.clientWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, document.documentElement.clientHeight - menu.offsetHeight - 8)) + 'px';
  menu.firstElementChild.focus();
}

function setupManageFiles() {
  const add = document.getElementById('btn-files-new');
  add.hidden = !canManageFiles();
  if (!canManageFiles()) return;
  add.addEventListener('click', () => newFile(null));
  const tree = document.getElementById('md-files');
  tree.addEventListener('click', e => {
    const more = e.target.closest('.row-menu');
    if (!more) return;
    e.stopImmediatePropagation(); // not a folder to open
    const r = more.getBoundingClientRect();
    openFileMenu(more.parentElement.querySelector(':scope > .tree-item'), r.left, r.bottom + 4);
  }, true);
  tree.addEventListener('contextmenu', e => {
    const item = e.target.closest('.tree-item');
    if (!item) return;
    e.preventDefault();
    const r = item.getBoundingClientRect();
    openFileMenu(item, e.clientX || r.left + 20, e.clientY || r.bottom);
  });
  tree.addEventListener('keydown', e => {
    const item = e.target.closest('a.tree-item');
    if (!item || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'F2') renameFile(item.href);
    else if (e.key === 'Delete') removeFile(item.href);
    else return;
    e.preventDefault();
  });
  document.addEventListener('pointerdown', e => { if (!e.target.closest('#md-file-menu')) closeFileMenu(); });
}
