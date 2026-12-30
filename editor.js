/* global chrome */
// Editor UI: table of contents, live preview, search, word count, save/
// download, the format toolbar, keyboard shortcuts, split-mode scroll sync,
// and view/edit/split mode switching. Depends on parser.js (parseMarkdown,
// slugify) and diagram-math.js (renderMermaidBlocks, renderMathBlocks)
// having already loaded — see manifest.json's content_scripts order. Reads
// and writes the shared `rawContent` / `currentMode` / `previewTimer` state
// declared in content.js; safe because those functions are only ever
// invoked after all content-script files have finished loading (see
// content.js's init()), by which point every file's top-level declarations
// already exist in the shared isolated-world global scope.
'use strict';

// ── TOC ──────────────────────────────────────────────────────────────────────

function buildTOC(container) {
  const hs = [...container.querySelectorAll('h1,h2,h3,h4,h5,h6')];
  if (hs.length < 3) return null;

  const nav = document.createElement('nav');
  nav.id = 'md-toc';
  nav.setAttribute('aria-label', 'Contents');

  // Build tree from flat heading list
  const minLevel = Math.min(...hs.map(h => +h.tagName[1]));
  const root = { level: minLevel - 1, children: [] };
  const stack = [root];
  hs.forEach(h => {
    const node = { level: +h.tagName[1], h, children: [] };
    while (stack.length > 1 && stack[stack.length - 1].level >= node.level) stack.pop();
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  });

  const CHEVRON = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;

  function renderList(nodes) {
    if (!nodes.length) return null;
    const ul = document.createElement('ul');
    nodes.forEach(node => {
      const li = document.createElement('li');
      const hasChildren = node.children.length > 0;
      const row = document.createElement('div');
      row.className = 'toc-row';

      if (hasChildren) {
        li.classList.add('toc-open');
        const btn = document.createElement('button');
        btn.className = 'toc-toggle';
        btn.setAttribute('aria-label', 'Toggle section');
        btn.setAttribute('aria-expanded', 'true');
        btn.innerHTML = CHEVRON;
        btn.addEventListener('click', e => {
          e.stopPropagation();
          const open = li.classList.toggle('toc-open');
          btn.setAttribute('aria-expanded', String(open));
        });
        row.appendChild(btn);
      } else {
        const leaf = document.createElement('span');
        leaf.className = 'toc-leaf';
        row.appendChild(leaf);
      }

      const a = document.createElement('a');
      a.href = '#' + node.h.id;
      // Label from the heading text minus footnote markers ("Intro¹" → "Intro").
      const label = node.h.cloneNode(true);
      label.querySelectorAll('.fn-ref, .heading-anchor').forEach(el => el.remove());
      a.textContent = label.textContent.trim();
      row.appendChild(a);
      li.appendChild(row);

      if (hasChildren) {
        const childUl = renderList(node.children);
        if (childUl) li.appendChild(childUl);
      }
      ul.appendChild(li);
    });
    return ul;
  }

  const list = renderList(root.children);
  if (list) nav.appendChild(list);
  return nav;
}

// ── Copy / Download Buttons ──────────────────────────────────────────────────

function attachCopyButtons(container) {
  container.querySelectorAll('.cb-copy').forEach(btn => {
    btn.addEventListener('click', () => {
      const code = btn.closest('.cb-wrap').querySelector('code').textContent;
      navigator.clipboard.writeText(code).then(() => {
        btn.textContent = 'Copied!';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 2000);
      }).catch(() => {});
    });
  });
}

// Hover "copy link" button on each heading. Icon-only (no text nodes) so it
// stays out of the TOC labels, search matches and DOCX export.
const ANCHOR_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    ok ? resolve() : reject(new Error('copy failed'));
  });
}

function attachHeadingAnchors(container) {
  container.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]').forEach(h => {
    if (h.querySelector('.heading-anchor')) return;
    const btn = document.createElement('button');
    btn.className = 'heading-anchor';
    btn.type = 'button';
    btn.title = 'Copy link to this section';
    btn.setAttribute('aria-label', 'Copy link to this section');
    btn.innerHTML = ANCHOR_ICON;
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const url = location.href.split('#')[0] + '#' + encodeURIComponent(h.id.replace(USER_ID_PREFIX, ''));
      copyText(url).then(() => showToast('Link copied'), () => showToast('Could not copy link'));
    });
    h.appendChild(btn);
  });
}

function attachImageDownloadButtons(container) {
  container.querySelectorAll('.img-download-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();

      // The image next to the button, not the button's own data: a document can
      // contain a button of its own that names another file.
      const wrap = btn.closest('.img-wrap');
      const img = wrap && wrap.querySelector('img');
      if (!img || !img.src) return;
      const src = img.src;
      const alt = btn.dataset.alt || 'image';
      const outside = outsideImages(wrap).includes(src);
      if (outside && !window.confirm(`This image is outside the document's folder:\n\n${plainPath(src)}\n\nDownload a copy?`)) return;

      try {
        // Try to fetch the image
        const blob = await fetchImage(src, outside);

        // Create download link
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;

        // Extract filename from URL or use alt text
        let filename = alt;
        try {
          const urlObj = new URL(src, location.href);
          const pathname = urlObj.pathname;
          const match = pathname.match(/\/([^\/]+\.(png|jpg|jpeg|gif|webp|svg|bmp|ico))$/i);
          if (match) filename = decodeURIComponent(match[1]);
        } catch {}

        // Ensure filename has extension
        if (!filename.match(/\.(png|jpg|jpeg|gif|webp|svg|bmp|ico)$/i)) {
          filename += '.png';
        }

        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        // Clean up object URL
        setTimeout(() => URL.revokeObjectURL(url), 100);

        // Show feedback
        const originalHTML = btn.innerHTML;
        btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>';
        btn.classList.add('downloaded');
        setTimeout(() => {
          btn.innerHTML = originalHTML;
          btn.classList.remove('downloaded');
        }, 2000);

      } catch (error) {
        console.error('Failed to download image:', error);
        // Fallback: open in new tab — only for plain web/file URLs, never
        // javascript:/data: or anything else a Markdown file could smuggle in.
        try {
          const u = new URL(src, location.href);
          if (['http:', 'https:', 'file:'].includes(u.protocol)) window.open(u.href, '_blank', 'noopener');
        } catch {}
      }
    });
  });
}

function showToast(msg) {
  const toast = document.getElementById('md-toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add('visible');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toast.classList.remove('visible'), 2200);
}

// ── Live Preview ─────────────────────────────────────────────────────────────

function schedulePreviewUpdate() {
  onDocumentEdited();
  clearTimeout(previewTimer);
  previewTimer = setTimeout(flushPreview, 220);
}

function attachImageErrorHandlers(container) {
  container.querySelectorAll('img').forEach(img => {
    if (img.complete && img.naturalWidth === 0 && img.src) markImageBroken(img);
    else img.addEventListener('error', () => markImageBroken(img), { once: true });
  });
}

function markImageBroken(img) {
  const span = document.createElement('span');
  span.className = 'img-broken';
  span.dataset.src = img.getAttribute('src') || ''; // for the link checker
  span.textContent = '⚠ Image not found: ' + (img.alt || img.getAttribute('src') || 'unknown');
  img.replaceWith(span);
}

// Wires up everything a freshly rendered preview needs. Used by the initial
// render, flushPreview (editing) and live reload.
function decoratePreview(container) {
  if (viewerSettings.mermaid) renderMermaidBlocks(container);
  else showDiagramSources(container);
  attachCopyButtons(container);
  if (viewerSettings.math) renderMathBlocks(container);
  attachImageErrorHandlers(container);
  attachImageDownloadButtons(container);
  attachHeadingAnchors(container);
  attachTaskToggles(container);
  makeZoomablesFocusable(container);
  linkNotes(container);
}

// Mermaid turned off in settings: show each diagram's source as a code block
// instead of a "Loading diagram…" placeholder.
function showDiagramSources(container) {
  container.querySelectorAll('.mermaid-pending').forEach(el => {
    const tpl = document.createElement('template');
    tpl.innerHTML = sanitizeHtml(codeBlockHtml('mermaid', el.dataset.diagram || ''));
    el.replaceWith(tpl.content);
  });
}

// "4 min read" next to the filename, from the current Markdown source.
function updateReadingTime(src) {
  const el = document.getElementById('md-readtime');
  if (!el) return;
  const { words, minutes } = wordStats(src);
  el.textContent = words ? `${minutes} min read` : '';
  el.title = words ? `${words.toLocaleString()} words` : '';
}

function renderPreview(src) {
  const preview = document.getElementById('md-content');
  if (!preview) return;
  preview.innerHTML = parseMarkdown(src);
  decoratePreview(preview);
  refreshToc();
  updateReadingTime(src);
  scheduleHeadingConnectorUpdate();
}

function flushPreview() {
  const ta = document.getElementById('md-editor');
  if (!ta) return;
  rawContent = ta.value;
  renderPreview(rawContent);
}

// ── Search Functionality ───────────────────────────────────────────────────────

let searchState = {
  query: '',
  matches: [],
  currentMatch: -1,
  highlights: []
};

function clearHighlights() {
  searchState.highlights.forEach(el => {
    const parent = el.parentNode;
    if (parent) {
      parent.replaceChild(document.createTextNode(el.textContent), el);
      parent.normalize();
    }
  });
  searchState.highlights = [];
  searchState.matches = [];
  searchState.currentMatch = -1;
}

// Not part of the text, or drawn from a source that marks would break.
const NOT_SEARCHED = 'button, svg, .cb-bar, .heading-anchor, .mermaid-wrap, .mermaid-pending, .math-pending, .katex, .katex-display, .no-search';
const TEXT_BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, dt, dd, summary, figcaption, div';

// The searchable text of the preview, and the text nodes it came from. A blank
// line separates blocks, so nothing is found across two of them.
function previewText(container) {
  const nodes = [];
  let text = '';
  let block = null;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType !== Node.TEXT_NODE) {
      if (node.tagName === 'BR') text += '\n';
      continue;
    }
    if (node.parentElement.closest(NOT_SEARCHED)) continue;
    const own = node.parentElement.closest(TEXT_BLOCKS);
    if (own !== block && text) text += '\n\n';
    block = own;
    nodes.push({ node, start: text.length });
    text += node.data;
  }
  return { text, nodes };
}

// Highlights every match and goes to one: the first, or the one whose number
// `pick(simplified text, matches)` returns. Returns how many there are.
function highlightSearchMatches(query, container, pick) {
  clearHighlights();
  searchState.query = query;
  const { text, nodes } = previewText(container);
  const simple = MdSearch.simplify(text);
  const found = MdSearch.findIn(simple, MdSearch.simplifyQuery(query), text);

  // Last match first, so the positions before it stay right while text nodes
  // are split. A match can run through several nodes, e.g. into bold text.
  let n = nodes.length - 1;
  for (let i = found.length - 1; i >= 0; i--) {
    const { start, end } = found[i];
    while (nodes[n].start >= end) n--;
    const marks = [];
    for (let k = n; k >= 0; k--) {
      const { node, start: at } = nodes[k];
      const from = Math.max(start - at, 0);
      const to = Math.min(end - at, node.length);
      if (from < to) {
        if (to < node.length) node.splitText(to);
        const part = from ? node.splitText(from) : node;
        const mark = document.createElement('mark');
        mark.className = 'search-highlight';
        part.replaceWith(mark);
        mark.append(part);
        // What is left of this node is before the match.
        if (!from) nodes[k] = { node: { length: 0 }, start: at };
        marks.unshift(mark);
      }
      if (at <= start) break;
    }
    searchState.matches.unshift(marks);
    searchState.highlights.push(...marks);
  }

  if (found.length) {
    searchState.currentMatch = pick ? pick(simple, found) : 0;
    scrollToMatch(searchState.currentMatch, pick ? 'instant' : 'smooth');
  }
  updateSearchUI();
  return found.length;
}

function scrollToMatch(index, behavior = 'smooth') {
  if (index < 0 || index >= searchState.matches.length) return;

  // Remove previous current match highlight
  searchState.highlights.forEach(m => m.classList.remove('search-highlight-current'));

  // Add current match highlight
  const current = searchState.matches[index];
  current.forEach(m => m.classList.add('search-highlight-current'));

  // Open collapsed sections around it, then scroll into view
  for (let d = current[0].closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
  current[0].scrollIntoView({ behavior, block: 'center' });
}

function updateSearchUI() {
  const count = document.getElementById('search-count');
  const input = document.getElementById('search-input');

  if (count) {
    if (searchState.matches.length === 0) {
      count.textContent = 'No results';
      count.className = 'search-count search-no-results';
    } else {
      count.textContent = `${searchState.currentMatch + 1} of ${searchState.matches.length}`;
      count.className = 'search-count';
    }
  }
}

function nextMatch() {
  if (searchState.matches.length === 0) return;
  searchState.currentMatch = (searchState.currentMatch + 1) % searchState.matches.length;
  scrollToMatch(searchState.currentMatch);
  updateSearchUI();
}

function prevMatch() {
  if (searchState.matches.length === 0) return;
  searchState.currentMatch = (searchState.currentMatch - 1 + searchState.matches.length) % searchState.matches.length;
  scrollToMatch(searchState.currentMatch);
  updateSearchUI();
}

function closeSearch() {
  const searchContainer = document.getElementById('search-container');
  if (searchContainer) {
    searchContainer.classList.add('search-hidden');
  }
  clearHighlights();
}

function openSearch() {
  const searchContainer = document.getElementById('search-container');
  const searchInput = document.getElementById('search-input');
  if (searchContainer) {
    searchContainer.classList.remove('search-hidden');
    searchInput.focus();
  }
}

// ── Word Count ───────────────────────────────────────────────────────────────

function updateWordCount() {
  const ta = document.getElementById('md-editor');
  const wc = document.getElementById('md-wc');
  if (!ta || !wc) return;
  const { words, minutes } = wordStats(ta.value);
  wc.textContent = `${words.toLocaleString()} words · ${minutes} min · ${ta.value.length.toLocaleString()} chars`;
}

// ── Save / Download ──────────────────────────────────────────────────────────

// Chrome lets a page write to a file only after the user picked it. That is asked
// for once per opened document; the handle is never stored.
let _saveHandle = null;
let _saving = false;

async function saveFile() {
  if (_saving) return;
  _saving = true;
  try {
    if (await saveInPlace()) return;
    // currentText(), not the textarea: the editor is empty until first opened.
    const content = currentText();
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: getFilename(),
          types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown'] } }]
        });
        const wasDirty = isDirty();
        // Chrome doesn't tell where the picked file is. It is the open one when
        // the open one now has what was written, and hadn't before.
        const isOpenFile = await writeTo(handle, content) && wasDirty && handle.name === getFilename();
        if (isOpenFile) _saveHandle = handle;
        showToast(isOpenFile ? 'Saved — from now on without asking' : 'File saved');
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    downloadFile(content);
  } finally {
    _saving = false;
  }
}

// Saves to the open file without a dialog, when the user has picked it before, or
// a folder it is in. Returns false when a dialog is needed.
async function saveInPlace() {
  let handle = _saveHandle;
  try {
    if (!handle) {
      const folder = await docFolder();
      if (folder) handle = await folder.getFileHandle(getFilename());
    }
    if (!handle) return false;
    await rereadDisk();
    if (!isDirty()) { showToast('No changes to save'); return true; }
    if (_diskConflict && !window.confirm('This file was changed by another program since you opened it. Replace those changes with yours?')) return true;
    if (await writeTo(handle, currentText())) { showToast('File saved'); return true; }
  } catch { /* access withdrawn, or the file is gone */ }
  _saveHandle = _docFolder = _allowed = null;
  showToast("Couldn't save to this file. Choose where to save it.");
  return false;
}

// Writes the text, and returns whether the open file has it now.
async function writeTo(handle, content) {
  _savedText = content;
  const out = await handle.createWritable();
  await out.write(forDisk(content));
  await out.close();
  await rereadDisk();
  return diskContent === content;
}

function downloadFile(content) {
  const blob = new Blob([forDisk(content)], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: getFilename() }).click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('Downloaded');
}

// ── Format Apply ─────────────────────────────────────────────────────────────

function applyFormat(type) {
  const ta = document.getElementById('md-editor');
  if (!ta) return;

  const ss = ta.selectionStart;
  const se = ta.selectionEnd;
  const val = ta.value;
  const sel = val.slice(ss, se);
  const lineStart = val.lastIndexOf('\n', ss - 1) + 1;
  const lineEndRaw = val.indexOf('\n', se);
  const lineEnd = lineEndRaw === -1 ? val.length : lineEndRaw;
  const currentLine = val.slice(lineStart, lineEnd);

  let newVal, newSS, newSE;

  const wrap = (before, placeholder, after = before) => {
    const text = sel || placeholder;
    newVal = val.slice(0, ss) + before + text + after + val.slice(se);
    newSS = ss + before.length;
    newSE = newSS + text.length;
  };

  const wrapLines = (prefix, placeholder) => {
    const lines = (sel || placeholder).split('\n');
    const ins = lines.map((l, i) =>
      typeof prefix === 'function' ? prefix(l, i) : prefix + l
    ).join('\n');
    newVal = val.slice(0, ss) + ins + val.slice(se);
    newSS = ss; newSE = ss + ins.length;
  };

  switch (type) {
    case 'bold':   wrap('**', 'bold text');   break;
    case 'italic': wrap('*',  'italic text'); break;
    case 'strike': wrap('~~', 'text');        break;
    case 'code':   wrap('`',  'code');        break;

    case 'link': {
      const label = sel || 'link text';
      const ins = `[${label}](url)`;
      newVal = val.slice(0, ss) + ins + val.slice(se);
      newSS = ss + label.length + 3; newSE = newSS + 3; // select "url"
      break;
    }
    case 'image': {
      const alt = sel || 'alt text';
      const ins = `![${alt}](url)`;
      newVal = val.slice(0, ss) + ins + val.slice(se);
      newSS = ss + alt.length + 4; newSE = newSS + 3;
      break;
    }

    case 'h1': case 'h2': case 'h3': case 'h4': {
      const lvl = { h1: '#', h2: '##', h3: '###', h4: '####' }[type];
      const stripped = currentLine.replace(/^#{1,6}\s/, '');
      const existing = currentLine.match(/^(#{1,6})\s/);
      const newLine = (existing && existing[1] === lvl) ? stripped : `${lvl} ${stripped}`;
      newVal = val.slice(0, lineStart) + newLine + val.slice(lineEnd);
      newSS = lineStart + newLine.length; newSE = newSS;
      break;
    }

    case 'ul':    wrapLines('- ',    'List item');  break;
    case 'ol':    wrapLines((l, i) => `${i + 1}. ${l}`, 'List item'); break;
    case 'task':  wrapLines('- [ ] ', 'Task item'); break;
    case 'quote': wrapLines('> ',    'Quoted text'); break;

    case 'codeblock': {
      const code = sel || 'code here';
      const ins = `\`\`\`\n${code}\n\`\`\``;
      newVal = val.slice(0, ss) + ins + val.slice(se);
      newSS = ss + 4; newSE = newSS + code.length;
      break;
    }

    case 'mathinline': wrap('$', 'x^2'); break;

    case 'mathblock': {
      // Delimiters go on their own lines — required for a multi-line LaTeX
      // formula, and just as valid for a short one — so this template is the
      // one shape that always works, without the user needing to know the
      // convention themselves.
      const formula = sel || 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}';
      const ins = `$$\n${formula}\n$$`;
      newVal = val.slice(0, ss) + ins + val.slice(se);
      newSS = ss + 3; newSE = newSS + formula.length;
      break;
    }
    case 'hr': {
      const prefix = ss > 0 && val[ss - 1] !== '\n' ? '\n' : '';
      const ins = `${prefix}\n---\n\n`;
      newVal = val.slice(0, ss) + ins + val.slice(se);
      newSS = newSE = ss + ins.length;
      break;
    }
    case 'table': {
      insertTable(ta);
      return;
    }
    default: return;
  }

  editText(ta, newVal, newSS, newSE);
}

// ── Editor Keyboard Handler ───────────────────────────────────────────────────

function handleEditorKeydown(e) {
  const ta = e.currentTarget;
  if (e.isComposing) return; // the key belongs to the input method
  if (noteMenuKey(e)) return;

  // Ctrl / Cmd shortcuts
  if (e.ctrlKey || e.metaKey) {
    const map = { b: 'bold', i: 'italic', k: 'link', e: 'code' };
    if (map[e.key.toLowerCase()]) { e.preventDefault(); applyFormat(map[e.key.toLowerCase()]); return; }
    if (e.key.toLowerCase() === 's') { e.preventDefault(); saveFile(); return; }
  }

  // Tab → next cell in a table, else indent / unindent
  if (e.key === 'Tab') {
    e.preventDefault();
    if (tabInTable(ta, e.shiftKey)) return;
    const { selectionStart: ss, selectionEnd: se, value: val } = ta;
    if (ss === se && !e.shiftKey) { editText(ta, val.slice(0, ss) + '  ' + val.slice(ss), ss + 2); return; }
    const changed = indentLines(val, ss, se, e.shiftKey);
    if (changed) editText(ta, changed.text, changed.start, changed.end);
    return;
  }

  // Enter → continue list items automatically
  if (e.key === 'Enter') {
    const { selectionStart: ss, selectionEnd: se, value: val } = ta;
    const ls = val.lastIndexOf('\n', ss - 1) + 1;
    const line = val.slice(ls, ss);

    const ul = line.match(/^(\s*)([-*+])\s(?:\[[ xX]\]\s)?(.*)$/);
    if (ul) {
      e.preventDefault();
      if (!ul[3].trim()) {
        // Empty item → exit list
        editText(ta, val.slice(0, ls) + '\n' + val.slice(se), ls + 1);
      } else {
        const prefix = `${ul[1]}${ul[2]} `;
        editText(ta, val.slice(0, ss) + '\n' + prefix + val.slice(se), ss + 1 + prefix.length);
      }
      return;
    }

    const ol = line.match(/^(\s*)(\d+)\.\s(.*)$/);
    if (ol) {
      e.preventDefault();
      if (!ol[3].trim()) {
        editText(ta, val.slice(0, ls) + '\n' + val.slice(se), ls + 1);
      } else {
        const prefix = `${ol[1]}${+ol[2] + 1}. `;
        editText(ta, val.slice(0, ss) + '\n' + prefix + val.slice(se), ss + 1 + prefix.length);
      }
      return;
    }
  }
}

// ── Scroll Sync (split mode) ──────────────────────────────────────────────────

let _scrollSyncReady = false;

function setupScrollSync() {
  if (_scrollSyncReady) return; // listeners stay attached between visits to split mode
  const editor  = document.getElementById('md-editor');
  const preview = document.getElementById('md-content');
  if (!editor || !preview) return;
  _scrollSyncReady = true;
  let lock = false;
  editor.addEventListener('scroll', () => {
    if (lock) return; lock = true;
    const r = editor.scrollTop / Math.max(1, editor.scrollHeight - editor.clientHeight);
    preview.scrollTop = r * (preview.scrollHeight - preview.clientHeight);
    scheduleHeadingConnectorUpdate();
    requestAnimationFrame(() => { lock = false; });
  });
  preview.addEventListener('scroll', () => {
    if (lock) return; lock = true;
    const r = preview.scrollTop / Math.max(1, preview.scrollHeight - preview.clientHeight);
    editor.scrollTop = r * (editor.scrollHeight - editor.clientHeight);
    scheduleHeadingConnectorUpdate();
    requestAnimationFrame(() => { lock = false; });
  });
}

// ── Mode Sync Helpers ─────────────────────────────────────────────────────────

// Returns a stateful function that generates deduplicated heading IDs —
// mirrors the counter logic in parseBlocks so editor-text scanning stays in sync.
function makeIdCounter() {
  const map = new Map();
  return text => {
    const base = slugify(text);
    const n = map.get(base) || 0;
    map.set(base, n + 1);
    return userId(n === 0 ? base : `${base}-${n}`);
  };
}

// Returns the ID of the heading currently visible near the top of the preview.
function getActiveHeadingId() {
  const active = document.querySelector('#md-toc a.active');
  if (active) return active.getAttribute('href').slice(1);
  const content = document.getElementById('md-content');
  if (!content) return null;
  const top = content.getBoundingClientRect().top;
  for (const h of content.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const r = h.getBoundingClientRect();
    if (r.top >= top && r.top < top + content.clientHeight * 0.6) return h.id;
  }
  return null;
}

// Every heading in the Markdown source as { id, line }, using the same
// dedup-id scheme parseBlocks uses. Skips fenced code, where "# x" is a comment.
function sourceHeadings(lines) {
  const nextId = makeIdCounter();
  const found = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const f = lines[i].match(/^(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1];
      else if (lines[i].trim() === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const atx = lines[i].match(/^(#{1,6})\s+(.*?)\s*(?:\s+#+)?\s*$/);
    if (atx) {
      found.push({ id: nextId(atx[2]), line: i });
      continue;
    }
    if (i + 1 < lines.length && lines[i].trim()) {
      const nxt = lines[i + 1].trim();
      if (/^=+$/.test(nxt) || (/^-+$/.test(nxt) && !/^[-*+]\s/.test(lines[i]))) {
        found.push({ id: nextId(lines[i].trim()), line: i });
      }
    }
  }
  return found;
}

// Returns the 0-based line index of the heading with the given id, or -1.
function findHeadingLineIndex(lines, id) {
  const h = sourceHeadings(lines).find(x => x.id === id);
  return h ? h.line : -1;
}

// An empty, invisible box that wraps text exactly like the editor does.
function editorMirror(editor) {
  const cs = getComputedStyle(editor);
  const mirror = document.createElement('div');
  for (const prop of ['fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'lineHeight', 'tabSize', 'padding']) {
    mirror.style[prop] = cs[prop];
  }
  Object.assign(mirror.style, {
    position: 'absolute', top: '0', left: '0', visibility: 'hidden', boxSizing: 'border-box',
    width: editor.clientWidth + 'px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word',
  });
  return mirror;
}

// Source headings with their pixel offset inside the editor. Long lines
// soft-wrap, so offsets are measured in a hidden copy of the text rather than
// computed from line numbers. The editor must be visible.
function editorHeadingTops(editor) {
  const lines = editor.value.split('\n');
  const mirror = editorMirror(editor);
  let from = 0;
  const marks = sourceHeadings(lines).map(({ id, line }) => {
    if (line > from) mirror.append(lines.slice(from, line).join('\n') + '\n');
    from = line;
    const mark = document.createElement('span');
    mark.textContent = '\u200b';
    mirror.append(mark);
    return { id, mark };
  });
  document.body.appendChild(mirror);
  const tops = marks.map(({ id, mark }) => ({ id, top: mark.offsetTop }));
  mirror.remove();
  return tops;
}

// How far below the editor's top edge the current section's heading sits.
// Used both to place it (View → Edit) and to find it again (Edit → View).
function editorAnchorOffset(editor) {
  return editor.clientHeight * 0.1;
}

// Scrolls the editor textarea so that the heading with `id` is near the top.
function syncEditorToHeading(id) {
  const editor = document.getElementById('md-editor');
  if (!editor || !id) return;
  const h = editorHeadingTops(editor).find(x => x.id === id);
  if (h) editor.scrollTop = Math.max(0, h.top - editorAnchorOffset(editor));
}

// Where the reader was when they left View. Coming back without having
// scrolled the editor returns to exactly this spot.
let _viewAnchor = null;

function captureViewAnchor(id) {
  const content = document.getElementById('md-content');
  const el = id && document.getElementById(id);
  return {
    id,
    offset: el ? el.getBoundingClientRect().top - content.getBoundingClientRect().top : 0,
    scrollTop: content ? content.scrollTop : 0,
    editorTop: null, // set once the editor has been positioned
  };
}

function restoreViewAnchor(content, anchor) {
  if (!anchor.id) { content.scrollTop = anchor.scrollTop; return true; }
  const el = document.getElementById(anchor.id);
  if (!el) return false; // heading renamed or removed
  const top = el.getBoundingClientRect().top - content.getBoundingClientRect().top;
  content.scrollTo({ top: content.scrollTop + top - anchor.offset, behavior: 'instant' });
  return true;
}

// ── Heading Connector (split mode) ────────────────────────────────────────────
// Draws a curved line from the active heading in the preview to its matching
// line in the editor, so it's visually obvious which section the two panes
// are lined up on — useful because scroll sync is ratio-based and can drift
// when a rendered block (a diagram, a math box) takes very different
// vertical space than its raw source lines.

let _connectorRaf = null;

function scheduleHeadingConnectorUpdate() {
  if (_connectorRaf) return;
  _connectorRaf = requestAnimationFrame(() => {
    _connectorRaf = null;
    updateHeadingConnector();
  });
}

// Finds the heading whose section the preview's current scroll position is
// within — the last heading (in document order) that has scrolled up to or
// past the container's own top edge, defaulting to the first heading if
// none has yet. Deliberately not getActiveHeadingId(): that one only marks a
// heading "active" once the scroll-spy IntersectionObserver has fired with
// it inside a narrow band near the top, which can lag or never trigger
// right after switching into split mode — this always returns something as
// soon as there's at least one heading.
function getCurrentPreviewHeadingId(container) {
  const headings = container.querySelectorAll('h1,h2,h3,h4,h5,h6');
  if (!headings.length) return null;
  const containerTop = container.getBoundingClientRect().top;
  let current = headings[0];
  for (const h of headings) {
    if (h.getBoundingClientRect().top <= containerTop + 1) current = h;
    else break;
  }
  return current.id;
}

function updateHeadingConnector() {
  const svg = document.getElementById('md-heading-connector');
  if (!svg) return;

  if (currentMode !== 'split') {
    svg.classList.remove('visible');
    return;
  }

  const preview = document.getElementById('md-content');
  const editor  = document.getElementById('md-editor');
  if (!preview || !editor) {
    svg.classList.remove('visible');
    return;
  }

  const id = getCurrentPreviewHeadingId(preview);
  const headingEl = id && document.getElementById(id);
  if (!headingEl) {
    svg.classList.remove('visible');
    return;
  }

  const lineIndex = findHeadingLineIndex(editor.value.split('\n'), id);
  if (lineIndex === -1) {
    svg.classList.remove('visible');
    return;
  }

  const previewRect = preview.getBoundingClientRect();
  const editorRect  = editor.getBoundingClientRect();
  const headingRect = headingEl.getBoundingClientRect();

  const style = getComputedStyle(editor);
  const lh = parseFloat(style.lineHeight) || 22;
  const paddingTop = parseFloat(style.paddingTop) || 0;

  // Clamp each end to stay within its own pane's visible bounds — rather
  // than hiding the line — so the connector still shows *direction* even
  // when the two panes have drifted apart (ratio-based scroll sync doesn't
  // keep them pixel-aligned when a block renders at very different heights
  // in each pane, which is exactly when this is most useful to see).
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const edgeMargin = 6;

  const startX = previewRect.right;
  const startY = clamp(
    headingRect.top + headingRect.height / 2,
    previewRect.top + edgeMargin, previewRect.bottom - edgeMargin
  );
  const endX = editorRect.left;
  const rawEndY = editorRect.top + paddingTop + (lineIndex + 0.5) * lh - editor.scrollTop;
  const endY = clamp(rawEndY, editorRect.top + edgeMargin, editorRect.bottom - edgeMargin);

  const midX = (startX + endX) / 2;
  svg.querySelector('path').setAttribute(
    'd', `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`
  );
  svg.classList.add('visible');
}

window.addEventListener('resize', scheduleHeadingConnectorUpdate);


// ── Mode Management ───────────────────────────────────────────────────────────

function setMode(mode) {
  const prevMode = currentMode;
  currentMode = mode;
  const layout   = document.getElementById('md-layout');
  const tocWrap  = document.getElementById('md-toc-wrap');
  const editor   = document.getElementById('md-editor');

  if (!layout) return;

  // ── Capture scroll anchors BEFORE layout change (elements still visible) ──
  // View → Edit/Split: remember which heading is on screen in the preview
  const viewHeadingId = (mode !== 'view' && prevMode === 'view')
    ? getActiveHeadingId() : null;
  if (mode !== 'view' && prevMode === 'view') _viewAnchor = captureViewAnchor(viewHeadingId);

  // Edit/Split → View: read editor position while editor is still displayed
  let editHeadingIds = [];
  let editScrollRatio = null;
  let editorMoved = true;
  if (mode === 'view' && prevMode !== 'view' && editor) {
    const y = editor.scrollTop + editorAnchorOffset(editor) + 1;
    // Nearest first
    editHeadingIds = editorHeadingTops(editor).filter(h => h.top <= y).map(h => h.id).reverse();
    editScrollRatio = editor.scrollTop / Math.max(1, editor.scrollHeight - editor.clientHeight);
    // Split mode's scroll sync can nudge the editor by a few pixels.
    const lh = parseFloat(getComputedStyle(editor).lineHeight) || 22;
    editorMoved = !_viewAnchor ||
      (_viewAnchor.editorTop !== null && Math.abs(editor.scrollTop - _viewAnchor.editorTop) > lh);
  }

  // Update mode button states
  document.querySelectorAll('.mode-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.mode === mode);
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  });

  layout.dataset.mode = mode;

  if (mode === 'view') {
    // Apply captured editor position to the now-visible preview
    if (prevMode === 'edit' || prevMode === 'split') {
      requestAnimationFrame(() => {
        const content = document.getElementById('md-content');
        if (!content) return;
        if (!editorMoved && restoreViewAnchor(content, _viewAnchor)) return;
        const el = editHeadingIds.map(id => document.getElementById(id)).find(Boolean);
        if (el) { el.scrollIntoView({ block: 'start', behavior: 'instant' }); return; }
        content.scrollTop = editScrollRatio * (content.scrollHeight - content.clientHeight);
      });
    }
  }

  if (mode === 'edit' || mode === 'split') {
    // Seed editor with current rawContent on first use
    if (editor && !editor.dataset.seeded) {
      editor.value = rawContent;
      editor.dataset.seeded = '1';
      updateWordCount();
    }
    if (mode === 'split') {
      flushPreview();
      setupScrollSync();
    }
    // Scrolling to the caret here would drag the preview along in split mode.
    editor && editor.focus({ preventScroll: true });
    // Scroll editor to the section that was visible in the preview
    if (prevMode === 'view') {
      requestAnimationFrame(() => {
        syncEditorToHeading(viewHeadingId);
        if (_viewAnchor && editor) _viewAnchor.editorTop = editor.scrollTop;
      });
    }
  }

  // Registered after any scroll-position rAFs above, so it runs once they've
  // landed (rAF callbacks run in registration order within the same frame);
  // also handles hiding the connector when leaving split mode.
  scheduleHeadingConnectorUpdate();
}

// ── Format Bar HTML ───────────────────────────────────────────────────────────

function buildFmtBarHTML() {
  const btn = (fmt, label, title) =>
    `<button class="fmt-btn" data-fmt="${fmt}" title="${title}">${label}</button>`;
  const sep = '<span class="fmt-sep"></span>';

  return `
    <div class="fmt-group">
      ${btn('h1','H1','Heading 1')}${btn('h2','H2','Heading 2')}${btn('h3','H3','Heading 3')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('bold',  '<b>B</b>',    'Bold (Ctrl+B)')}
      ${btn('italic','<i>I</i>',    'Italic (Ctrl+I)')}
      ${btn('strike','<s>S</s>',    'Strikethrough')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('link',  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg> Link', 'Link (Ctrl+K)')}
      ${btn('image', '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg> Image', 'Image')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('code',      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>', 'Inline code (Ctrl+E)')}
      ${btn('codeblock', '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="2" y="3" width="20" height="18" rx="2"/><line x1="2" y1="9" x2="22" y2="9"/><line x1="8" y1="15" x2="10" y2="15"/><line x1="14" y1="15" x2="16" y2="15"/></svg>', 'Code block')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('mathinline', '<i>x</i>', 'Inline math ($x$)')}
      ${btn('mathblock',  '∑', 'Block math — for longer formulas ($$ on its own line before and after)')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('ul',   '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="9" y1="6" x2="20" y2="6"/><line x1="9" y1="12" x2="20" y2="12"/><line x1="9" y1="18" x2="20" y2="18"/><circle cx="4" cy="6" r="1.5" fill="currentColor"/><circle cx="4" cy="12" r="1.5" fill="currentColor"/><circle cx="4" cy="18" r="1.5" fill="currentColor"/></svg>', 'Bullet list')}
      ${btn('ol',   '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/></svg>', 'Numbered list')}
      ${btn('task', '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="5" width="6" height="6" rx="1"/><polyline points="5 8 7 10 9 6"/><line x1="13" y1="8" x2="21" y2="8"/><rect x="3" y="13" width="6" height="6" rx="1"/><line x1="13" y1="16" x2="21" y2="16"/></svg>', 'Task list')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('quote', '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1zm12 0c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/></svg>', 'Blockquote')}
      ${btn('hr',    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="5" y1="12" x2="19" y2="12"/></svg>', 'Horizontal rule')}
      ${btn('table', '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="12" y1="3" x2="12" y2="21"/></svg>', 'Insert table')}
    </div>
    <span class="fmt-spacer"></span>
    <span id="md-wc" class="wc-label"></span>
    <button id="btn-save" class="fmt-action" title="Save file (Ctrl+S)">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg> Save
    </button>
    <button id="btn-dl" class="fmt-action" title="Download as .md">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg> Download
    </button>`;
}

// ── Scroll Spy ───────────────────────────────────────────────────────────────

// Highlights the TOC link for the section being read and keeps that link
// centred in the sidebar as the page scrolls.

let _scrollSpyCleanup = null;

function setupScrollSpy() {
  if (_scrollSpyCleanup) _scrollSpyCleanup(); // re-run after live reload
  _scrollSpyCleanup = null;

  const toc = document.getElementById('md-toc');
  const content = document.getElementById('md-content');
  if (!toc || !content) return;

  const links = new Map();
  toc.querySelectorAll('a[href^="#"]').forEach(a => links.set(a.getAttribute('href').slice(1), a));

  // Just below the headings' 60px scroll-margin-top, so a clicked heading
  // counts as current once it lands.
  const ACTIVE_LINE = 80;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let raf = null;
  let active = null;
  let revealed = null; // last link the sidebar was scrolled to

  function currentHeading() {
    // Looked up each time: editing re-renders the preview with new elements.
    const headings = [...content.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(h => links.has(h.id));
    if (!headings.length) return null;
    const max = content.scrollHeight - content.clientHeight;
    // The last sections may be too short to ever reach the top.
    if (content.scrollTop > 0 && content.scrollTop >= max - 2) return headings[headings.length - 1];
    const line = content.getBoundingClientRect().top + ACTIVE_LINE;
    let current = headings[0];
    for (const h of headings) {
      if (h.getBoundingClientRect().top > line) break;
      current = h;
    }
    return current;
  }

  function activate(link) {
    if (active) active.classList.remove('active');
    link.classList.add('active');
    active = link;
    // auto-expand any collapsed ancestor sections
    for (let el = link.parentElement; el && el !== toc; el = el.parentElement) {
      if (el.tagName === 'LI' && el.querySelector(':scope > ul') && !el.classList.contains('toc-open')) {
        el.classList.add('toc-open');
        const btn = el.querySelector('.toc-toggle');
        if (btn) btn.setAttribute('aria-expanded', 'true');
      }
    }
  }

  // Scrolls only the sidebar; scrollIntoView() could also move its ancestors.
  function reveal(link) {
    const t = toc.getBoundingClientRect();
    const r = link.getBoundingClientRect();
    const top = toc.scrollTop + r.top - t.top - (toc.clientHeight - r.height) / 2;
    const instant = !revealed || reducedMotion.matches; // no animation on first load
    toc.scrollTo({ top, behavior: instant ? 'instant' : 'smooth' });
    revealed = link;
  }

  function update() {
    raf = null;
    if (!content.clientHeight) return; // hidden in edit mode
    const heading = currentHeading();
    if (!heading) return;
    const link = links.get(heading.id);
    if (link !== active) activate(link);
    if (link !== revealed && toc.clientHeight) reveal(link); // hidden in split mode
  }
  function schedule() {
    if (raf === null) raf = requestAnimationFrame(update);
  }

  content.addEventListener('scroll', schedule, { passive: true });
  // Catches up when a mode switch or window resize reflows the page.
  const resize = new ResizeObserver(schedule);
  resize.observe(toc);
  resize.observe(content);
  schedule();

  _scrollSpyCleanup = () => {
    content.removeEventListener('scroll', schedule);
    resize.disconnect();
    if (raf !== null) cancelAnimationFrame(raf);
  };
}
