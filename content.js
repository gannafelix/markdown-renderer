/* global chrome */
// Entry point — loaded LAST (see manifest.json's content_scripts order) so
// everything it calls (parser.js's parseMarkdown, diagram-math.js's
// renderMermaidBlocks/renderMathBlocks, editor.js's buildTOC/setMode/etc.)
// has already been declared in the shared isolated-world global scope. Owns
// the one bit of app-wide mutable state (rawContent/currentMode/
// previewTimer) that those other files read and write — kept as bare
// top-level declarations (no IIFE wrapper) so they're visible there too.
'use strict';

// ── Detection ────────────────────────────────────────────────────────────────

const MD_EXTS = ['.md', '.markdown', '.mdown', '.mkd', '.mkdn', '.mdwn', '.mdtext'];

function isMarkdownPage() {
  const url = location.href.toLowerCase().split('?')[0].split('#')[0];
  if (!MD_EXTS.some(e => url.endsWith(e))) return false;

  // Browsers display plain-text files as a bare <pre> inside <body>
  const body = document.body;
  if (!body) return false;
  const realChildren = [...body.children].filter(
    el => !['SCRIPT', 'STYLE', 'LINK', 'META'].includes(el.tagName)
  );
  return realChildren.length === 0 ||
    (realChildren.length === 1 && realChildren[0].tagName === 'PRE');
}

function getFilename() {
  return decodeURIComponent(location.pathname.split('/').pop() || 'document.md');
}

// ── State ────────────────────────────────────────────────────────────────────

let rawContent = '';
let currentMode = 'view'; // 'view' | 'edit' | 'split'
let previewTimer = null;
let viewerSettings = normalizeSettings({}); // replaced by stored settings in init()

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'auto') root.removeAttribute('data-theme');
  else root.dataset.theme = theme;
}

// ── Page Renderer ─────────────────────────────────────────────────────────────

function render(src) {
  rawContent = src;
  const title = getDocTitle(src, getFilename());
  const html  = parseMarkdown(src);

  document.title = title;
  document.documentElement.lang = docLanguage(src);
  document.head.innerHTML = `
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${esc(title)}</title>`;

  document.body.innerHTML = `
    <div id="md-root">
      <header id="md-bar">
        <div class="bar-left">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
          <span id="md-fname">${esc(getFilename())}</span>
          <span id="md-readtime" class="readtime"></span>
        </div>
        <div class="bar-center">
          <div class="mode-sw">
            <button class="mode-btn active" data-mode="view" aria-pressed="true">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg> View
            </button>
            <button class="mode-btn" data-mode="edit" aria-pressed="false">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> Edit
            </button>
            <button class="mode-btn" data-mode="split" aria-pressed="false">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg> Split
            </button>
          </div>
        </div>
        <div class="bar-right">
          <span class="nav-badge" title="Mermaid diagram support enabled">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
            Mermaid
          </span>
          <span class="nav-badge nav-badge-latex" title="LaTeX math support enabled">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12h4l2 8 4-16 2 8h4"/></svg>
            LaTeX
          </span>
          <button id="btn-export" title="Export, copy or print" aria-haspopup="menu" aria-expanded="false" aria-controls="export-menu">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M8 13l1.5 4 1.5-3 1.5 3 1.5-4"/></svg>
            <span class="btn-label">Export</span>
          </button>
          <button id="btn-present" title="Present as slides (Ctrl+Alt+P)" aria-label="Present as slides">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M12 17v4M8 21h8"/><path d="M10 7.5v5l4-2.5z"/></svg>
          </button>
          <button id="btn-search" title="Search (Ctrl+F)" aria-label="Search">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          </button>
          <button id="btn-theme" title="Toggle dark / light mode" aria-label="Toggle theme">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>
          </button>
        </div>
      </header>
      <div id="export-menu" class="pop-menu" role="menu" aria-labelledby="btn-export" hidden>
        <button type="button" role="menuitem" tabindex="-1" data-export="docx">Word document <kbd>Ctrl+Shift+E</kbd></button>
        <button type="button" role="menuitem" tabindex="-1" data-export="html">Web page (HTML)</button>
        <button type="button" role="menuitem" tabindex="-1" data-export="copy">Copy formatted text</button>
        <button type="button" role="menuitem" tabindex="-1" data-export="print">Print or save as PDF <kbd>Ctrl+P</kbd></button>
      </div>

      <div id="search-container" class="search-hidden" role="search" aria-label="Search in document">
        <div class="search-bar">
          <div class="search-input-wrapper">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input type="text" id="search-input" placeholder="Search in document..." autocomplete="off">
            <button id="search-close" title="Close" aria-label="Close search">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
          <div class="search-nav">
            <button id="search-prev" title="Previous match (Shift+Enter)" aria-label="Previous match">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg>
            </button>
            <span id="search-count" class="search-count">No results</span>
            <button id="search-next" title="Next match (Enter)" aria-label="Next match">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
          </div>
        </div>
      </div>

      <div id="md-banner" role="status" hidden>
        <span class="banner-text"></span>
        <button data-act="restore">Restore</button>
        <button data-act="discard">Discard</button>
      </div>

      <div id="md-layout" data-mode="view">
        <aside id="md-toc-wrap">
          <button id="btn-toc" title="Collapse sidebar" aria-label="Toggle sidebar">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
          </button>${buildSidebarHTML()}
        </aside>
        <main id="md-content" class="md-body">${html}</main>

        <div id="md-editor-pane">
          <div id="md-fmt-bar">${buildFmtBarHTML()}</div>
          ${buildFindBarHTML()}
          <textarea id="md-editor" spellcheck="true" placeholder="Start writing Markdown…"></textarea>
          ${buildTableBarHTML()}
        </div>

      </div>
    </div>
    <svg id="md-heading-connector" aria-hidden="true"><path/></svg>
    <div id="md-toast" role="status" aria-live="polite" aria-atomic="true"></div>`;

  // ── Sidebar ──────────────────────────────────────────────────────────────
  const tocWrap = document.getElementById('md-toc-wrap');
  setupSidebar();
  refreshToc();

  // ── Restore scroll position after reload ──────────────────────────────────
  const scrollKey = 'md-scroll:' + location.pathname + location.search;
  const content = document.getElementById('md-content');
  const saved = sessionStorage.getItem(scrollKey);
  if (saved) content.scrollTop = parseInt(saved, 10);
  content.addEventListener('scroll', () => {
    sessionStorage.setItem(scrollKey, content.scrollTop);
  }, { passive: true });

  // ── Copy buttons, diagrams, math, images, anchors, tasks ─────────────────
  decoratePreview(document.getElementById('md-content'));
  updateReadingTime(src);
  setupFindReplace();

  // ── Mode switcher ────────────────────────────────────────────────────────
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  // ── Format toolbar ────────────────────────────────────────────────────────
  document.getElementById('md-fmt-bar').addEventListener('click', e => {
    const btn = e.target.closest('.fmt-btn');
    if (btn) applyFormat(btn.dataset.fmt);
  });
  document.getElementById('btn-save').addEventListener('click', saveFile);
  document.getElementById('btn-dl').addEventListener('click', () => {
    downloadFile(currentText());
  });

  // ── Export ────────────────────────────────────────────────────────────────
  setupExportMenu();
  setupPresentation();
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'E' || e.key === 'e')) {
      e.preventDefault();
      exportWord();
    }
  });

  // ── Editor textarea ───────────────────────────────────────────────────────
  const editorEl = document.getElementById('md-editor');
  editorEl.addEventListener('keydown', handleEditorKeydown);
  setupImagePaste(editorEl);
  setupTableTools(editorEl);
  setupNoteLinks(editorEl);
  setupManageFiles();
  editorEl.addEventListener('input', () => {
    schedulePreviewUpdate();
    updateWordCount();
  });

  // ── Sidebar toggle (btn lives inside the sidebar, always visible) ────────
  document.getElementById('btn-toc').addEventListener('click', () => {
    const collapsed = tocWrap.classList.toggle('toc-collapsed');
    const btn = document.getElementById('btn-toc');
    btn.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  });


  document.getElementById('btn-theme').addEventListener('click', () => {
    const next = isDarkTheme() ? 'light' : 'dark';
    viewerSettings = { ...viewerSettings, theme: next }; // so onChanged sees no change
    applyTheme(next);
    saveSetting('theme', next);
    refreshMermaidTheme();
  });

  // ── Search functionality ───────────────────────────────────────────────────────
  const searchInput = document.getElementById('search-input');
  let searchTimeout;

  searchInput.addEventListener('input', (e) => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      const content = document.getElementById('md-content');
      if (content) {
        highlightSearchMatches(e.target.value, content);
      }
    }, 200);
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) {
        prevMatch();
      } else {
        nextMatch();
      }
    } else if (e.key === 'Escape') {
      closeSearch();
    }
  });

  document.getElementById('search-close').addEventListener('click', closeSearch);
  document.getElementById('search-next').addEventListener('click', nextMatch);
  document.getElementById('search-prev').addEventListener('click', prevMatch);

  document.getElementById('btn-search').addEventListener('click', () => {
    const searchContainer = document.getElementById('search-container');
    const isHidden = searchContainer.classList.contains('search-hidden');
    if (isHidden) {
      openSearch();
    } else {
      closeSearch();
    }
  });

  // Global shortcuts. Ctrl+F searches the preview — or, while editing, opens
  // the editor's find bar; Ctrl+H is find & replace; Ctrl+S saves from any
  // mode (e.g. after ticking task checkboxes); Ctrl+P prints; Ctrl+Shift+O goes
  // to another file; Ctrl+Shift+F searches in all of them.
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    const editing = currentMode === 'edit' ||
      (currentMode === 'split' && !!document.activeElement &&
        !!document.activeElement.closest('#md-editor-pane'));
    if (key === 'f' && !e.shiftKey) {
      e.preventDefault();
      if (editing) openFindReplace(false); else openSearch();
    } else if (key === 'h' && !e.shiftKey && currentMode !== 'view') {
      e.preventDefault();
      openFindReplace(true);
    } else if (key === 's' && !e.shiftKey && document.activeElement !== document.getElementById('md-editor')) {
      e.preventDefault(); // the editor's own handler covers Ctrl+S inside it
      saveFile();
    } else if (key === 'o' && e.shiftKey) {
      e.preventDefault();
      openQuickOpen();
    } else if (key === 'f' && e.shiftKey) {
      e.preventDefault();
      openFileSearch();
    } else if (key === 'p' && !e.shiftKey) {
      e.preventDefault();
      doPrint();
    }
  });
  // Printing from the browser menu: at least show the latest edits.
  window.addEventListener('beforeprint', () => {
    if (currentMode === 'edit' || currentMode === 'split') flushPreview();
    hideLocalLinks(document.getElementById('md-content'));
  });
  window.addEventListener('afterprint', () => {
    showLocalLinks();
    linkNotes(document.getElementById('md-content')); // those drawn just before printing
  });

  // Intercept hash-link clicks — Chrome blocks file:// → file://# navigation.
  // Covers both bare "#section" hrefs and same-file relative links like "doc.md#section".
  document.getElementById('md-root').addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (!a) return;
    const attr = a.getAttribute('href') || '';
    let id = null;
    if (attr.startsWith('#')) {
      id = decodeURIComponent(attr.slice(1));
    } else {
      try {
        const resolved = new URL(attr, location.href);
        if (resolved.pathname === location.pathname && resolved.hash) {
          id = decodeURIComponent(resolved.hash.slice(1));
        }
      } catch {}
    }
    if (id === null) return;
    e.preventDefault();
    if (!id) return;
    const el = findTarget(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

// Screen readers need the document language: front matter `lang:` /
// `language:` if given, else the browser's language.
function docLanguage(src) {
  const { fields } = extractFrontMatter(src.replace(/\r\n|\r/g, '\n'));
  const f = fields && fields.find(x => /^(lang|language)$/i.test(x.key));
  const v = f && f.value.replace(/^["']|["']$/g, '');
  if (v && /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(v)) return v;
  return navigator.language || 'en';
}

// ── Settings ─────────────────────────────────────────────────────────────────

// Theme, font size and content width (no re-render needed).
function applyAppearance(s) {
  applyTheme(s.theme);
  const root = document.documentElement;
  root.style.setProperty('--md-font-size', s.fontSize + 'px');
  root.style.setProperty('--md-max-width', CONTENT_WIDTHS[s.contentWidth]);
  // The toolbar badges advertise enabled features; hide them when off.
  const mBadge = document.querySelector('.nav-badge:not(.nav-badge-latex)');
  const lBadge = document.querySelector('.nav-badge-latex');
  if (mBadge) mBadge.hidden = !s.mermaid;
  if (lBadge) lBadge.hidden = !s.math;
}

// Settings changed in the popup (or another tab): apply live.
function watchSettings() {
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      const keys = Object.keys(changes).filter(k => k in SETTINGS_DEFAULTS);
      if (!keys.length) return;
      const prev = viewerSettings;
      const patch = {};
      keys.forEach(k => { patch[k] = changes[k].newValue; });
      viewerSettings = normalizeSettings({ ...prev, ...patch });
      applyAppearance(viewerSettings);
      if (prev.theme !== viewerSettings.theme) refreshMermaidTheme();
      if (prev.mermaid !== viewerSettings.mermaid || prev.math !== viewerSettings.math) {
        const content = document.getElementById('md-content');
        const scroll = content ? content.scrollTop : 0;
        renderPreview(currentText());
        if (content) content.scrollTop = scroll;
      }
    });
  } catch {}
}

// ── Static output (exports, print) ───────────────────────────────────────

// Diagrams bake in the current theme and render lazily (only when scrolled
// into view). For output that leaves the screen, re-render them in the light
// theme and force-render the pending ones. Formulas may still be on their way
// after an edit. Returns an async restore function.
async function prepareStaticOutput() {
  // Edit mode hides the preview, and what is hidden has no size to measure.
  document.getElementById('md-content').classList.add('measuring');
  const root = document.documentElement;
  const prevTheme = root.dataset.theme;
  const forceLight = isDarkTheme() &&
    !!document.querySelector('.mermaid-pending, .mermaid-wrap[data-diagram]');
  // Re-render the already-rendered diagrams in light FIRST (while pending ones are still
  // .mermaid-pending, so they aren't selected here) — then render the pending ones once
  // below. This avoids double-rendering the pending diagrams.
  if (forceLight) { root.dataset.theme = 'light'; await refreshMermaidTheme(); }
  await drawPending();
  return async () => {
    document.getElementById('md-content').classList.remove('measuring');
    if (forceLight) { applyTheme(prevTheme || 'auto'); await refreshMermaidTheme(); }
  };
}

// Draws the diagrams and formulas that are still waiting for their turn.
async function drawPending() {
  await Promise.all([...document.querySelectorAll('.mermaid-pending')].map(_renderOneDiagram));
  if (viewerSettings.math) await Promise.all([...document.querySelectorAll('.math-pending')].map(_renderOneMath));
}

let _printing = false;

async function doPrint() {
  if (_printing) return;
  _printing = true;
  try {
    if (currentMode === 'edit' || currentMode === 'split') flushPreview();
    const outside = outsideImages(document.getElementById('md-content'));
    const leaveOut = confirmOutsideImages(outside) ? [] : outside;
    const hidden = [...document.querySelectorAll('#md-content img')].filter(img => leaveOut.includes(img.src));
    const restoreTheme = await prepareStaticOutput();
    hidden.forEach(img => img.classList.add('left-out'));
    // Lazy images below the fold may not have loaded yet.
    const imgs = [...document.querySelectorAll('#md-content img')];
    imgs.forEach(img => { img.loading = 'eager'; });
    await Promise.race([
      Promise.all(imgs.map(img => img.complete ? null : new Promise(r => { img.onload = img.onerror = r; }))),
      new Promise(r => setTimeout(r, 3000)),
    ]);
    window.print(); // blocks until the print dialog closes
    hidden.forEach(img => img.classList.remove('left-out'));
    await restoreTheme();
  } finally {
    _printing = false;
  }
}

// ── Export ───────────────────────────────────────────────────────────────────

const EXPORT_MD_EXT = /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtext)$/i;

// Someone else's document could show a private picture from this computer, which
// would then be inside the exported file. So name every one, and ask. Long lists
// are asked about in parts: Chrome cuts off long messages.
function confirmOutsideImages(images) {
  const PART = 8;
  for (let i = 0; i < images.length; i += PART) {
    const part = images.slice(i, i + PART);
    const which = images.length > PART ? ` (${i + 1}–${i + part.length} of ${images.length})` : '';
    if (!window.confirm(`This document shows images from outside its folder${which}:\n\n${part.map(plainPath).join('\n')}\n\nInclude them? Cancel leaves them all out.`)) return false;
  }
  return images.length > 0;
}

// A path for a message: file names can hold line breaks, or characters that turn
// the text around, and be long enough to push the rest out of sight.
function plainPath(url) {
  const path = displayPath(url).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '\ufffd');
  return path.length > 120 ? path.slice(0, 40) + '…' + path.slice(-79) : path;
}

// Runs `work(container, baseName)`, which returns the message to show, with the
// button showing progress and the preview up to date and ready to be read.
async function runExport(work) {
  const btn = document.getElementById('btn-export');
  if (btn.classList.contains('exporting')) return;
  if (currentMode === 'edit' || currentMode === 'split') flushPreview();
  closeSearch(); // its highlights are not part of the document
  const orig = btn.innerHTML;
  btn.classList.add('exporting');
  btn.disabled = true;
  btn.innerHTML = '<svg class="spin" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg><span class="btn-label">Exporting…</span>';
  let restore = async () => {};
  try {
    // #md-content is itself the .md-body container (see render()).
    const container = document.getElementById('md-content');
    _outsideImagesAllowed = confirmOutsideImages(outsideImages(container));
    restore = await prepareStaticOutput();
    showToast(await work(container, getFilename().replace(EXPORT_MD_EXT, '') || 'document'));
  } catch (err) {
    console.error('Export failed:', err);
    showToast('Export failed — see console');
  } finally {
    await restore();
    btn.classList.remove('exporting');
    btn.disabled = false;
    btn.innerHTML = orig;
  }
}

const exportedMessage = (name, skipped) => skipped
  ? `Exported — ${skipped} item${skipped > 1 ? 's' : ''} couldn't be embedded`
  : 'Exported ' + name;

const exportWord = () => runExport(async (container, base) => {
  const { skipped } = await window.MdDocx.export({ container, filename: base + '.docx', title: document.title || base });
  return exportedMessage(base + '.docx', skipped);
});

const exportHtml = () => runExport(async (container, base) => {
  const { html, skipped } = await buildHtmlFile(container, document.title || base);
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: base + '.html' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return exportedMessage(base + '.html', skipped);
});

const copyAsFormatted = () => runExport(async container => {
  await copyFormatted(container);
  return 'Copied — paste it into an email or document';
});

function setupExportMenu() {
  const btn = document.getElementById('btn-export');
  const menu = document.getElementById('export-menu');
  const items = [...menu.querySelectorAll('button')];
  const actions = { docx: exportWord, html: exportHtml, copy: copyAsFormatted, print: doPrint };

  const toggle = open => {
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (!open) return;
    const r = btn.getBoundingClientRect();
    menu.style.top = r.bottom + 6 + 'px';
    menu.style.right = Math.max(8, document.documentElement.clientWidth - r.right) + 'px';
    items[0].focus();
  };
  btn.addEventListener('click', () => toggle(menu.hidden));
  menu.addEventListener('click', e => {
    const item = e.target.closest('button');
    if (!item) return;
    toggle(false);
    btn.focus();
    actions[item.dataset.export]();
  });
  menu.addEventListener('keydown', e => {
    const i = items.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) items[(to + items.length) % items.length].focus();
    else if (e.key === 'Escape') { toggle(false); btn.focus(); }
    else { if (e.key === 'Tab') toggle(false); return; }
    e.preventDefault();
  });
  document.addEventListener('pointerdown', e => {
    if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) toggle(false);
  });
}

// ── Init ─────────────────────────────────────────────────────────────────────

// The manifest adds content.css to Markdown files only, never to other local
// pages. Its patterns are case-sensitive and cover .md and .MD; for a name like
// "a.Md" this returns the styles to add, else ''.
async function missingStyles() {
  if (getComputedStyle(document.documentElement).getPropertyValue('--toc-bg')) return '';
  return (await fetch(chrome.runtime.getURL('content.css'))).text();
}

function init() {
  if (!isMarkdownPage()) return;
  const pre = document.querySelector('pre');
  const src = pre ? pre.textContent : document.body.innerText;
  if (!src.trim()) return;

  // Capture the initial hash before rendering. We strip it from the URL so
  // Chrome doesn't attempt a file:// hash navigation (which can error and
  // abort in-flight requests).
  const startHash = decodeURIComponent(location.hash.slice(1));
  if (startHash) history.replaceState(null, '', location.pathname + location.search);

  // Settings first, so the page never flashes the wrong theme or size.
  Promise.all([loadSettings(), missingStyles()]).then(([s, css]) => {
    viewerSettings = s;
    applyAppearance(s);
    render(src);
    if (css) document.head.append(Object.assign(document.createElement('style'), { textContent: css }));
    applyAppearance(s); // toolbar exists now (badges)
    initDocState(src);
    watchSettings();
    scrollToStartHash(startHash);
  });
}

function scrollToStartHash(startHash) {
  const line = startHash.match(LINE_HASH);
  const at = startHash.match(/^mv-at=(\d+)$/); // from the Links tab
  if (startHash === 'mv-edit') { // a file that was just created
    setMode('edit');
    const ta = document.getElementById('md-editor');
    ta.setSelectionRange(ta.value.length, ta.value.length);
  } else if (line) goToOpenedMatch(line[1] - 1);
  else if (at) goToLine(at[1] - 1);
  else if (startHash) {
    requestAnimationFrame(() => {
      const el = findTarget(startHash);
      if (el) el.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
