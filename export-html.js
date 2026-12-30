/* global chrome, currentText, fetchImage, mathToPng, bytesToBase64, svgToPng, USER_ID_PREFIX */
// Export to a single HTML file, and copying the document as formatted text for
// email and word processors. Both work on an inert copy of the rendered page.
'use strict';

// A copy of the rendered document without the viewer's own controls. `pairs`
// links the elements that need more work to the live ones they came from, whose
// size and state the copy doesn't have.
function copyDocument(container, title) {
  const doc = document.implementation.createHTMLDocument(title);
  const main = doc.importNode(container, true);
  const pair = selector => {
    const live = container.querySelectorAll(selector);
    return [...main.querySelectorAll(selector)].map((copy, i) => ({ copy, live: live[i] }));
  };
  const pairs = {
    images: pair('img'),
    math: pair('.math-block, .math-inline').filter(p => p.copy.querySelector('math')),
    diagrams: pair('.mermaid-wrap').filter(p => p.copy.querySelector('svg')),
    checkboxes: pair('input[type="checkbox"]'),
  };
  pairs.checkboxes.forEach(({ copy, live }) => {
    copy.toggleAttribute('checked', live.checked);
    copy.setAttribute('disabled', '');
    copy.removeAttribute('title');
  });
  // Front matter is left out, as when printing.
  main.querySelectorAll('script, .cb-copy, .img-download-btn, .heading-anchor, .md-frontmatter').forEach(el => el.remove());
  main.querySelectorAll('mark.search-highlight').forEach(el => el.replaceWith(...el.childNodes));
  main.querySelectorAll('[data-zoomable]').forEach(el => ['tabindex', 'role', 'aria-label'].forEach(a => el.removeAttribute(a)));
  // Someone else's document could name notes to learn where they are on this
  // computer, or whether they exist. So leave out what was found.
  main.querySelectorAll('a[data-as-written]').forEach(el => {
    if (el.dataset.asWritten) el.setAttribute('href', el.dataset.asWritten);
    else el.removeAttribute('href');
    el.removeAttribute('title');
    el.classList.remove('note-missing');
  });
  main.querySelectorAll('*').forEach(el => {
    if (el.closest('svg')) return; // diagrams refer to their own ids
    Object.keys(el.dataset).forEach(key => delete el.dataset[key]);
    if (el.id.startsWith(USER_ID_PREFIX)) el.id = el.id.slice(USER_ID_PREFIX.length);
    const href = el.getAttribute('href');
    if (href && href.startsWith('#' + USER_ID_PREFIX)) el.setAttribute('href', '#' + href.slice(1 + USER_ID_PREFIX.length));
  });
  return { doc, main, pairs };
}

const toDataUri = async blob => `data:${blob.type};base64,${bytesToBase64(new Uint8Array(await blob.arrayBuffer()))}`;

// Puts the images' data into the copy. Returns how many local ones are missing;
// online images that can't be read keep their address and still work online.
async function embedImages(images) {
  const failed = await Promise.all(images.map(async ({ copy, live }) => {
    copy.removeAttribute('loading');
    const src = live.getAttribute('src') || '';
    if (/^data:/i.test(src)) return 0;
    try {
      copy.setAttribute('src', await toDataUri(await fetchImage(src)));
      copy.removeAttribute('srcset');
      return 0;
    } catch {
      return /^https?:/i.test(live.src) ? 0 : 1;
    }
  }));
  return failed.reduce((a, b) => a + b, 0);
}

// ── HTML file ────────────────────────────────────────────────────────────────

// The rules of content.css that apply to `doc`, light theme only.
async function usedCss(doc) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(await (await fetch(chrome.runtime.getURL('content.css'))).text());
  // querySelector finds no "::before" or ":hover", so look for the element itself.
  const PSEUDO = '::?(?:before|after|hover|focus-visible|focus|active|target)\\b';
  const alone = new RegExp(`(^|[\\s,>+~])(?:${PSEUDO})+`, 'g');
  const attached = new RegExp(PSEUDO, 'g');
  const applies = selector => {
    if (selector.includes('scrollbar')) return false;
    try {
      return !!doc.querySelector(selector.replace(alone, '$1*').replace(attached, ''));
    } catch {
      return false;
    }
  };
  const collect = rules => [...rules].map(rule => {
    if (rule instanceof CSSStyleRule) return applies(rule.selectorText) ? rule.cssText : '';
    if (rule instanceof CSSMediaRule && !rule.conditionText.includes('prefers-')) {
      const inner = collect(rule.cssRules);
      return inner && `@media ${rule.conditionText} {\n${inner}\n}`;
    }
    return '';
  }).filter(Boolean).join('\n');
  // content.css is made for a page with its own scrolling panes and zoomable images.
  return collect(sheet.cssRules) + `
html, body { height: auto; overflow: visible; }
.md-body img, .md-body img:hover { cursor: auto; transform: none; }
.mermaid-wrap, .mermaid-wrap * { cursor: auto !important; }
@media (max-width: 900px) { .md-body { padding: 24px 20px; } }`;
}

// Returns { html, skipped }.
async function buildHtmlFile(container, title) {
  const { doc, main, pairs } = copyDocument(container, title);
  // Browsers show MathML themselves; KaTeX's other half needs its fonts.
  pairs.math.forEach(({ copy }) => {
    copy.querySelectorAll('.katex-display, .katex').forEach(el => {
      const math = el.querySelector('math');
      if (!math || !copy.contains(el)) return; // no formula, or already replaced with its parent
      math.querySelectorAll('annotation').forEach(a => a.remove());
      el.replaceWith(math);
    });
  });
  const skipped = await embedImages(pairs.images);

  const body = doc.createElement('main');
  body.className = 'md-body';
  body.append(...main.childNodes);
  doc.body.append(body);
  doc.documentElement.lang = document.documentElement.lang;
  const meta = attrs => {
    const el = doc.createElement('meta');
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return el;
  };
  const style = doc.createElement('style');
  style.textContent = await usedCss(doc);
  doc.head.prepend(
    meta({ charset: 'utf-8' }),
    meta({ name: 'viewport', content: 'width=device-width, initial-scale=1' }),
    // Nothing in the document needs scripts, so none can run.
    meta({ 'http-equiv': 'Content-Security-Policy', content: "default-src 'none'; img-src * data:; style-src 'unsafe-inline'" }),
  );
  doc.head.append(style);
  return { html: '<!DOCTYPE html>\n' + doc.documentElement.outerHTML, skipped };
}

// ── Formatted copy ───────────────────────────────────────────────────────────

// Mail and word processors drop stylesheets, so the basics go on the elements.
const MONO = 'font-family:Consolas,Menlo,monospace;';
const INLINE_STYLES = {
  'code.ic': MONO + 'background-color:#f0f2f4;',
  pre: MONO + 'font-size:10pt;background-color:#f6f8fa;padding:12px;white-space:pre-wrap;',
  'blockquote, .md-alert': 'margin:12px 0;padding-left:12px;border-left:4px solid #8c959f;',
  table: 'border-collapse:collapse;',
  'th, td': 'border:1px solid #d1d9e0;padding:6px 12px;',
  mark: 'background-color:#fff3b0;',
};

async function buildClipboardHtml(container) {
  const { doc, main, pairs } = copyDocument(container, '');
  const picture = async (el, live, render, alt) => {
    const { bytes, wPx, hPx } = await render(live);
    const img = doc.createElement('img');
    img.src = 'data:image/png;base64,' + bytesToBase64(bytes);
    img.width = wPx;
    img.height = hPx;
    img.alt = alt;
    img.style.verticalAlign = 'middle';
    el.replaceChildren(img);
  };
  for (const { copy, live } of pairs.math) {
    const tex = copy.querySelector('annotation')?.textContent || '';
    try { await picture(copy, live.querySelector('.katex'), mathToPng, tex); } catch { copy.textContent = tex; }
  }
  for (const { copy, live } of pairs.diagrams) {
    try { await picture(copy, live.querySelector('svg'), svgToPng, 'Diagram'); } catch { copy.textContent = live.dataset.diagram || ''; }
  }
  pairs.images.forEach(({ copy, live }) => { if (live.clientWidth) copy.width = live.clientWidth; });
  await embedImages(pairs.images);

  pairs.checkboxes.forEach(({ copy, live }) => copy.replaceWith(live.checked ? '☑' : '☐'));
  main.querySelectorAll('.md-alert-icon, .fn-back').forEach(el => el.remove());
  main.querySelectorAll('.md-alert-title, summary').forEach(el => {
    const p = doc.createElement('p');
    const b = doc.createElement('b');
    b.append(...el.childNodes);
    p.append(b);
    el.replaceWith(p);
  });
  main.querySelectorAll('.cb-wrap').forEach(el => el.replaceWith(el.querySelector('pre')));
  // Links into this file or to files on this computer lead nowhere elsewhere.
  main.querySelectorAll('a').forEach(a => {
    if (!/^(https?|mailto|tel):/i.test(a.getAttribute('href') || '')) a.replaceWith(...a.childNodes);
  });
  Object.entries(INLINE_STYLES).forEach(([selector, css]) => {
    main.querySelectorAll(selector).forEach(el => el.setAttribute('style', css + (el.getAttribute('style') || '')));
  });
  main.querySelectorAll('.tbl-wrap, .img-wrap, details, label').forEach(el => el.replaceWith(...el.childNodes));
  main.querySelectorAll('*').forEach(el => { el.removeAttribute('class'); el.removeAttribute('id'); });
  return main.innerHTML;
}

// Formatted for editors that take it, Markdown for those that only take text.
// The clipboard gets promises, so this still counts as the user's click however
// long the pictures take.
function copyFormatted(container) {
  const blob = (type, text) => new Blob([text], { type });
  return navigator.clipboard.write([new ClipboardItem({
    'text/html': buildClipboardHtml(container).then(html => blob('text/html', html)),
    'text/plain': blob('text/plain', currentText()),
  })]);
}
