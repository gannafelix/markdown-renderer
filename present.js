/* global module, closeSearch, currentMode, drawPending, flushPreview, makeDialog, sourceHeadings, trapTab, USER_ID_PREFIX, userId */
// Presentation mode: shows the document as full-screen slides. The slides are
// copies of the rendered blocks, so everything the preview can show works.
'use strict';

// Which blocks go on which slide, given the tag names of the document's blocks:
// lists of indexes. A horizontal rule starts a new slide. A document without
// rules starts one at each heading of levels 1 and 2, or of its highest level.
function slideRanges(tags) {
  const byRule = tags.includes('HR');
  const levels = tags.filter(t => /^H[1-6]$/.test(t)).map(t => +t[1]);
  const deepest = Math.max(2, Math.min(...levels, 6));
  const slides = [[]];
  tags.forEach((tag, i) => {
    const starts = byRule ? tag === 'HR' : /^H[1-6]$/.test(tag) && +tag[1] <= deepest;
    if (starts) slides.push([]);
    if (tag !== 'HR') slides[slides.length - 1].push(i);
  });
  return slides.filter(s => s.length);
}

if (typeof module !== 'undefined' && module.exports) module.exports = { slideRanges };

// ── Page only ────────────────────────────────────────────────────────────────

// Slides are laid out for this size and enlarged to fill the screen.
const SLIDE_WIDTH = 1280;
const SLIDE_HEIGHT = 720;
const SLIDE_SHRINK = 0.5; // a full slide gets smaller, down to this; then it scrolls

async function startPresentation() {
  if (document.querySelector('[aria-modal="true"]')) return;
  const returnFocus = document.activeElement;
  const content = document.getElementById('md-content');
  const icon = d => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

  const dialog = document.createElement('div');
  dialog.id = 'md-present';
  dialog.tabIndex = -1;
  makeDialog(dialog, 'Presentation');
  dialog.innerHTML = `
    <div class="pr-stage"><p class="pr-wait">Preparing slides…</p></div>
    <div class="pr-bar">
      <button type="button" class="pr-prev" title="Previous slide (←)" aria-label="Previous slide">${icon('M15 18l-6-6 6-6')}</button>
      <span class="pr-count" role="status"></span>
      <button type="button" class="pr-next" title="Next slide (→)" aria-label="Next slide">${icon('M9 18l6-6-6-6')}</button>
      <button type="button" class="pr-close" title="End (Esc)" aria-label="End presentation">${icon('M18 6L6 18M6 6l12 12')}</button>
    </div>`;
  const stage = dialog.querySelector('.pr-stage');
  const count = dialog.querySelector('.pr-count');
  const prev = dialog.querySelector('.pr-prev');
  const next = dialog.querySelector('.pr-next');

  let slides = [];     // { el, blocks }: the slide, and its blocks in the document
  let at = -1;
  let first = 0;
  let idle = null;

  // Escape in full screen only leaves full screen, without a key event.
  const onFullscreen = () => { if (document.fullscreenElement) fit(); else close(); };
  function close() {
    if (!dialog.isConnected) return;
    clearTimeout(idle);
    window.removeEventListener('resize', fit);
    document.removeEventListener('fullscreenchange', onFullscreen);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    dialog.remove();
    if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
    // Go on reading where the slides ended.
    const from = at !== first && slides[at] && slides[at].blocks[0];
    if (from && from.isConnected && currentMode !== 'edit') from.scrollIntoView({ behavior: 'instant', block: 'start' });
  }

  // The largest size at which the slide needs no scrolling.
  function fit() {
    if (!slides[at]) return;
    const { el } = slides[at];
    const full = Math.min(stage.offsetWidth / SLIDE_WIDTH, stage.offsetHeight / SLIDE_HEIGHT);
    const fits = zoom => {
      el.style.zoom = zoom;
      el.style.width = stage.clientWidth / zoom + 'px';
      return stage.scrollHeight <= stage.clientHeight + 1 && stage.scrollWidth <= stage.clientWidth + 1;
    };
    if (fits(full)) return;
    let low = full * SLIDE_SHRINK;
    let high = full;
    if (!fits(low)) return;
    for (let i = 0; i < 6; i++) {
      const middle = (low + high) / 2;
      if (fits(middle)) low = middle; else high = middle;
    }
    fits(low);
  }

  function show(i) {
    if (i < 0 || i >= slides.length || i === at) return;
    at = i;
    stage.replaceChildren(slides[i].el);
    stage.scrollTop = 0;
    count.textContent = `${i + 1} / ${slides.length}`;
    // Not `disabled`, which would drop keyboard focus at the ends.
    prev.setAttribute('aria-disabled', String(i === 0));
    next.setAttribute('aria-disabled', String(i === slides.length - 1));
    fit();
  }

  // Down and Space first show the rest of a slide that is too long.
  function step(down) {
    const room = down ? stage.scrollHeight - stage.clientHeight - stage.scrollTop : stage.scrollTop;
    if (room > 2) stage.scrollBy({ top: (down ? 1 : -1) * stage.clientHeight * 0.8 });
    else show(at + (down ? 1 : -1));
  }

  function wake() {
    dialog.classList.remove('pr-idle');
    clearTimeout(idle);
    idle = setTimeout(() => dialog.classList.add('pr-idle'), 2500);
  }

  dialog.addEventListener('keydown', e => {
    e.stopPropagation(); // the page's shortcuts don't apply in here
    if (e.key === 'Tab') { wake(); trapTab(e, dialog); return; }
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('button, a, summary, input')) return;
    switch (e.key) {
      case 'ArrowRight': case 'Enter': show(at + 1); break;
      case 'ArrowLeft': case 'Backspace': show(at - 1); break;
      case 'ArrowDown': case 'PageDown': step(true); break;
      case 'ArrowUp': case 'PageUp': step(false); break;
      case ' ': step(!e.shiftKey); break;
      case 'Home': show(0); break;
      case 'End': show(slides.length - 1); break;
      default: return;
    }
    e.preventDefault();
  });
  dialog.addEventListener('mousemove', wake);
  prev.addEventListener('click', () => show(at - 1));
  next.addEventListener('click', () => show(at + 1));
  dialog.querySelector('.pr-close').addEventListener('click', close);
  dialog.addEventListener('click', e => {
    e.stopPropagation(); // the page would zoom images
    const link = e.target.closest('.pr-stage a');
    if (!link) return;
    const href = link.getAttribute('href') || (link.href && link.href.baseVal) || '';
    if (!href.startsWith('#')) return; // opens in a new tab
    e.preventDefault();
    let id = href.slice(1);
    try { id = decodeURIComponent(id); } catch { /* as it is */ }
    const target = document.getElementById(userId(id));
    if (target) show(slides.findIndex(s => s.blocks.some(b => b.contains(target))));
  });
  window.addEventListener('resize', fit);
  document.addEventListener('fullscreenchange', onFullscreen);

  document.body.append(dialog);
  dialog.focus();
  // Asked for at once: Chrome allows it only right after the click or key.
  if (dialog.requestFullscreen) dialog.requestFullscreen().catch(() => {}); // else it fills the window

  closeSearch(); // its highlights are not part of the document
  const caretLine = currentMode === 'edit' ? caretHeading() : null;
  if (currentMode !== 'view') flushPreview();
  content.classList.add('measuring'); // Edit mode hides the preview, which diagrams are measured in
  try {
    await drawPending();
    if (!dialog.isConnected) return;
    slides = buildSlides(content, fit);
  } finally {
    content.classList.remove('measuring');
  }
  if (!slides.length) { stage.firstElementChild.textContent = 'This document is empty.'; return; }
  first = startingSlide(slides, content, caretLine);
  show(first);
  wake();
}

// The id of the heading above the editor's caret.
function caretHeading() {
  const { value, selectionStart } = document.getElementById('md-editor');
  const line = value.slice(0, selectionStart).split('\n').length - 1;
  const heading = sourceHeadings(value.split('\n')).filter(h => h.line <= line).pop();
  return heading && heading.id;
}

// The slide being read or edited.
function startingSlide(slides, content, headingId) {
  if (currentMode === 'edit') {
    const heading = headingId && document.getElementById(headingId);
    return Math.max(0, slides.findIndex(s => s.blocks.some(b => b.contains(heading))));
  }
  const top = content.getBoundingClientRect().top + 60;
  const i = slides.findIndex(s => s.blocks[s.blocks.length - 1].getBoundingClientRect().bottom > top);
  return i === -1 ? slides.length - 1 : i;
}

function buildSlides(content, onChange) {
  const blocks = [...content.children].filter(b => !b.matches('.md-frontmatter'));
  return slideRanges(blocks.map(b => b.tagName)).map(range => {
    const own = range.map(i => blocks[i]);
    const el = document.createElement('div');
    el.className = 'md-body pr-slide';
    el.append(...own.map(b => b.cloneNode(true)));
    // A heading alone, or with a line or two, is a title.
    if (/^H[12]$/.test(own[0].tagName) && own.length <= 3 && own.slice(1).every(b => b.tagName === 'P' && !b.querySelector('img'))) {
      el.classList.add('pr-title');
    }
    el.querySelectorAll('.cb-copy, .img-download-btn, .heading-anchor').forEach(b => b.remove());
    el.querySelectorAll(`[id^="${USER_ID_PREFIX}"]`).forEach(b => b.removeAttribute('id'));
    el.querySelectorAll('[data-zoomable]').forEach(b => ['tabindex', 'role', 'aria-label'].forEach(a => b.removeAttribute(a)));
    el.querySelectorAll('input').forEach(b => { b.tabIndex = -1; b.removeAttribute('title'); }); // the styles keep clicks off
    el.querySelectorAll('img').forEach(img => {
      img.loading = 'eager';
      if (!img.complete) img.addEventListener('load', onChange, { once: true });
    });
    el.querySelectorAll('details').forEach(d => d.addEventListener('toggle', onChange));
    el.querySelectorAll('a').forEach(a => {
      const href = a.getAttribute('href') || a.getAttribute('xlink:href') || '';
      if (href.startsWith('#')) return;
      a.setAttribute('target', '_blank'); // keeps the presentation open
      a.setAttribute('rel', 'noopener noreferrer');
    });
    return { el, blocks: own };
  });
}

function setupPresentation() {
  document.getElementById('btn-present').addEventListener('click', startPresentation);
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.code === 'KeyP') {
      e.preventDefault();
      startPresentation();
    }
  });
}
