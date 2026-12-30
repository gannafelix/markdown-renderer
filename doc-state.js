/* global chrome */
// Document state: what's on disk vs. what's in the viewer.
//
//  - diskContent is the last text read from the file. The doc is "dirty"
//    when the current text (editor, or rawContent if the editor was never
//    opened) differs from it; the filename shows a dot while dirty.
//  - Live reload polls the file through the background service worker (a
//    content script can't fetch file:// URLs itself) and re-renders when the
//    file changed on disk — unless there are unsaved edits, which are kept.
//  - Drafts: unsaved edits are auto-saved to chrome.storage.local per file
//    path and offered back ("Restore") the next time the file is opened.
//  - Task checkboxes in the preview are clickable and edit the source.
//
// Loaded before content.js; shares the isolated-world global scope.
'use strict';

const LIVE_RELOAD_MS = 1500;
const DRAFTS_KEY = 'drafts';
const MAX_DRAFTS = 20;
const MAX_DRAFT_CHARS = 2000000;

let diskContent = null;
let _pollTimer = null;
let _polling = false;
let _readFailed = false;
let _draftTimer = null;
let _diskConflict = false; // the file changed on disk while there were unsaved edits
let _savedText = null;     // what this page wrote last
let _diskCrlf = false;     // the file has Windows line endings

// ── Current text & dirty state ───────────────────────────────────────────────

function editorSeeded() {
  const ta = document.getElementById('md-editor');
  return !!(ta && ta.dataset.seeded);
}

function currentText() {
  return editorSeeded() ? document.getElementById('md-editor').value : rawContent;
}

function isDirty() {
  return diskContent !== null && currentText() !== diskContent;
}

function updateDirtyIndicator() {
  const el = document.getElementById('md-fname');
  if (!el) return;
  const dirty = isDirty();
  el.classList.toggle('dirty', dirty);
  el.title = dirty ? 'Unsaved changes' : '';
}

// Called after every edit (editor typing, formatting, task toggles).
function onDocumentEdited() {
  updateDirtyIndicator();
  scheduleDraftSave();
  if (typeof frState !== 'undefined' && frState.open) {
    clearTimeout(onDocumentEdited._fr);
    onDocumentEdited._fr = setTimeout(() => { frRefresh(); }, 150);
  }
}

// Replaces the document text in memory (rawContent + editor).
function setDocumentText(text) {
  rawContent = text;
  const ta = document.getElementById('md-editor');
  if (ta) {
    if (ta.dataset.seeded) {
      const { selectionStart: ss, selectionEnd: se, scrollTop: st } = ta;
      ta.value = text;
      ta.setSelectionRange(Math.min(ss, text.length), Math.min(se, text.length));
      ta.scrollTop = st;
    } else {
      ta.value = text;
      ta.dataset.seeded = '1';
    }
    updateWordCount();
  }
}

// ── Reading the file ─────────────────────────────────────────────────────────

function normalizeText(t) {
  return t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

// The text as it is saved: with the line endings the file already has.
const forDisk = text => (_diskCrlf ? text.replace(/\r?\n/g, '\r\n') : text);

function readFileFromDisk() {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage({ type: 'mv-read-file', url: location.href }, res => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (!res || res.error) return reject(new Error(res ? res.error : 'No response'));
        const breaks = (res.text.match(/\n/g) || []).length;
        _diskCrlf = (res.text.match(/\r\n/g) || []).length * 2 > breaks;
        resolve(normalizeText(res.text));
      });
    } catch (e) {
      reject(e); // "Extension context invalidated" after the extension reloads
    }
  });
}

// Local images of the document that are outside its folder.
function outsideImages(container) {
  const folder = new URL('.', location.href);
  return [...new Set([...container.querySelectorAll('img')].map(img => img.src))].filter(src => {
    if (!src.startsWith('file:')) return false;
    return new URL(src).host !== folder.host || !fileKey(src).startsWith(fileKey(folder.href));
  });
}

// Whether the user let the export that is running include those; see runExport.
let _outsideImagesAllowed = false;

// An image's data. The worker reads local ones; see mv-read-image there.
async function fetchImage(src, outside = _outsideImagesAllowed) {
  const url = new URL(src, location.href);
  if (url.protocol !== 'file:') {
    const res = await fetch(url.href);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.blob();
  }
  const res = await chrome.runtime.sendMessage({ type: 'mv-read-image', url: url.href, outside });
  if (!res || res.error) throw new Error(res ? res.error : 'No response');
  return new Blob([Uint8Array.from(atob(res.data), c => c.charCodeAt(0))], { type: res.type });
}

// Re-renders the page from new text, keeping scroll position.
function applyExternalContent(text) {
  const content = document.getElementById('md-content');
  const scroll = content ? content.scrollTop : 0;
  setDocumentText(text);
  if (typeof clearHighlights === 'function') { clearHighlights(); updateSearchUI(); }
  renderPreview(text);
  document.title = getDocTitle(text, getFilename());
  if (content) content.scrollTop = scroll;
}

// Checks the file on disk once. `silent` suppresses the toast (first check).
async function checkDisk(silent) {
  if (_polling) return;
  _polling = true;
  try {
    let disk;
    try {
      disk = await readFileFromDisk();
    } catch (e) {
      if (!_readFailed) console.info('[Markdown Viewer] Live reload unavailable:', e.message);
      _readFailed = true;
      stopLiveReload();
      return;
    }
    if (disk === diskContent) return;

    const wasDirty = isDirty(); // relative to the previous disk content
    diskContent = disk;
    if (currentText() === disk) {
      clearDraft(); // saved (here or elsewhere) — now clean
      _diskConflict = false;
    } else if (disk === _savedText) {
      _diskConflict = false; // our own save; the user has typed on since
    } else if (!wasDirty) {
      applyExternalContent(disk);
      if (!silent) showToast('Reloaded — file changed on disk');
    } else {
      _diskConflict = true;
      if (!silent) showToast('File changed on disk — your unsaved edits were kept');
    }
    updateDirtyIndicator();
  } finally {
    _polling = false;
  }
}

function startLiveReload() {
  if (_pollTimer || _readFailed) return;
  _pollTimer = setInterval(() => { if (!document.hidden) checkDisk(false); }, LIVE_RELOAD_MS);
}

function stopLiveReload() {
  clearInterval(_pollTimer);
  _pollTimer = null;
}

// Reads the file now, after a check that may be under way.
async function rereadDisk() {
  while (_polling) await new Promise(r => setTimeout(r, 20));
  await checkDisk(true);
  updateDirtyIndicator();
}

// ── Drafts ───────────────────────────────────────────────────────────────────

function draftPath() {
  return decodeURIComponent(location.pathname);
}

function getDrafts() {
  return new Promise(resolve => {
    try { chrome.storage.local.get(DRAFTS_KEY, d => resolve((d && d[DRAFTS_KEY]) || {})); }
    catch { resolve({}); }
  });
}

function setDrafts(drafts) {
  try { chrome.storage.local.set({ [DRAFTS_KEY]: drafts }); } catch {}
}

function scheduleDraftSave() {
  clearTimeout(_draftTimer);
  _draftTimer = setTimeout(saveDraft, 800);
}

async function saveDraft() {
  if (!isDirty()) { clearDraft(); return; }
  const text = currentText();
  if (text.length > MAX_DRAFT_CHARS) return;
  const drafts = await getDrafts();
  drafts[draftPath()] = { text, savedAt: Date.now() };
  // Keep only the most recent drafts.
  const keys = Object.keys(drafts).sort((a, b) => drafts[b].savedAt - drafts[a].savedAt);
  for (const k of keys.slice(MAX_DRAFTS)) delete drafts[k];
  setDrafts(drafts);
}

async function clearDraft() {
  clearTimeout(_draftTimer);
  const drafts = await getDrafts();
  if (!(draftPath() in drafts)) return;
  delete drafts[draftPath()];
  setDrafts(drafts);
}

function hideBanner() {
  const b = document.getElementById('md-banner');
  if (b) b.hidden = true;
}

async function offerDraftRestore() {
  const drafts = await getDrafts();
  const d = drafts[draftPath()];
  if (!d) return;
  if (d.text === diskContent) { clearDraft(); return; } // already saved
  const banner = document.getElementById('md-banner');
  if (!banner) return;
  const when = new Date(d.savedAt).toLocaleString();
  banner.querySelector('.banner-text').textContent = `You have unsaved changes to this file from ${when}.`;
  banner.hidden = false;
  banner.querySelector('[data-act="restore"]').onclick = () => {
    hideBanner();
    setMode('edit');
    setDocumentText(d.text);
    renderPreview(d.text);
    updateDirtyIndicator();
    showToast('Draft restored — press Ctrl+S to save');
  };
  banner.querySelector('[data-act="discard"]').onclick = () => {
    hideBanner();
    clearDraft();
  };
}

// ── Task checkboxes ──────────────────────────────────────────────────────────

function attachTaskToggles(container) {
  container.querySelectorAll('input.task-cb').forEach((cb, index) => {
    cb.disabled = false;
    cb.title = 'Toggle task (unsaved until you press Ctrl+S)';
    cb.addEventListener('change', () => {
      const next = toggleTaskInSource(currentText(), index);
      if (next === null) {
        cb.checked = !cb.checked;
        showToast('Could not find this task in the source');
        return;
      }
      setDocumentText(next);
      if (currentMode === 'split') schedulePreviewUpdate();
      else onDocumentEdited();
    });
  });
}

// ── TOC refresh (after content changes) ──────────────────────────────────────

// Called by renderPreview, so the sidebar always matches the rendered headings.
function refreshToc() {
  const panel = document.getElementById('md-panel-contents');
  const content = document.getElementById('md-content');
  if (!panel || !content) return;
  const old = document.getElementById('md-toc');
  // Sections the reader collapsed stay collapsed across the rebuild.
  const collapsed = new Set();
  if (old) {
    old.querySelectorAll('li:not(.toc-open) > .toc-row > .toc-toggle + a')
      .forEach(a => collapsed.add(a.getAttribute('href')));
    old.remove();
  }
  const toc = buildTOC(content);
  if (toc) {
    toc.querySelectorAll('.toc-toggle + a').forEach(a => {
      if (!collapsed.has(a.getAttribute('href'))) return;
      a.closest('li').classList.remove('toc-open');
      a.previousElementSibling.setAttribute('aria-expanded', 'false');
    });
    panel.appendChild(toc);
  }
  updateSidebarTabs();
  setupScrollSpy(); // also detaches the old one when there is no TOC left
}

// ── Init ─────────────────────────────────────────────────────────────────────

function initDocState(initialText) {
  diskContent = initialText;
  updateDirtyIndicator();
  // First read re-baselines against the real bytes on disk (the page's <pre>
  // text can differ in encoding), then offers any saved draft.
  checkDisk(true).finally(offerDraftRestore);
  try {
    chrome.storage.local.get('liveReload', d => {
      if (!d || d.liveReload !== false) startLiveReload();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.liveReload) return;
      if (changes.liveReload.newValue === false) stopLiveReload();
      else startLiveReload();
    });
  } catch { startLiveReload(); }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && _pollTimer) checkDisk(false);
  });
  window.addEventListener('beforeunload', e => {
    if (isDirty()) { saveDraft(); e.preventDefault(); e.returnValue = ''; }
  });
}
