/* global module, MdNotes, TEXT_BLOCKS, askForFolder, currentMode, currentText, findTarget, flashBlock, folderMessage, folderName, noteFiles, parseMarkdown, pickerCell, revealCaret, slugify, USER_ID_PREFIX */
// Broken links in the open document, listed in the Links tab: files, pictures
// and headings that aren't there. Links to the web are not checked, so nothing
// leaves the computer.
'use strict';

// What has to be there for a link of the file `from` to work: null when it isn't
// ours to check, { id } for a place in this document, or { url, id } for a file.
function linkNeeds(href, from) {
  if (!href) return null;
  let url;
  try { url = new URL(href, from); } catch { return null; }
  const here = new URL(from);
  // Another computer isn't asked: that alone would tell it who is asking.
  if (url.protocol !== 'file:' || url.host !== here.host) return null;
  let id = url.hash.slice(1);
  try { id = decodeURIComponent(id); } catch { /* as it is */ }
  if (id.toLowerCase() === 'top') id = '';
  url.hash = url.search = '';
  if (href.startsWith('#') || url.pathname === here.pathname) return id ? { id } : null;
  if (!/\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtext)$/i.test(url.pathname)) id = ''; // e.g. x.pdf#page=2
  return { url: url.href, id };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { linkNeeds };

// ── Page only ────────────────────────────────────────────────────────────────

let _linkCheck = 0; // number of the latest check; older ones are dropped

const renderedCopy = text => {
  const tpl = document.createElement('template'); // inert: loads no pictures
  tpl.innerHTML = parseMarkdown(text);
  return tpl.content;
};

// The links and pictures of a rendered document, in order. Diagrams are left
// out: they are drawn later, and a copy doesn't have them.
const linksIn = root => [...root.querySelectorAll('a, img')].filter(el => !el.closest('svg, .mermaid-wrap'));

async function checkLinks() {
  const check = ++_linkCheck;
  const list = document.getElementById('md-broken');
  const status = document.getElementById('md-broken-status');
  list.replaceChildren();
  status.textContent = 'Checking links…';

  // From the text rather than the page, which is not up to date in Edit mode.
  const copy = renderedCopy(currentText());
  const links = linksIn(copy);
  const notes = links.some(a => a.dataset.note) ? await noteFiles(5000) : null;
  const broken = []; // { index, name, problem }
  const files = [];  // { index, name, url, id }
  links.forEach((el, index) => {
    const isImage = el.tagName === 'IMG';
    const note = el.dataset.note;
    const href = el.getAttribute(isImage ? 'src' : 'href');
    const name = (isImage ? el.alt : el.textContent.trim()) || note || href;
    let needs;
    if (note) {
      if (notes.error) return;
      const found = MdNotes.resolveNote(note, notes.index, location.href);
      if (!found) {
        if (!notes.partial) broken.push({ index, name, problem: `No Markdown file named “${note}” in ${folderName(new URL(notes.root).pathname)}` });
        return;
      }
      const slug = found.heading && slugify(found.heading);
      needs = linkNeeds(found.file.url + (slug ? '#' + encodeURIComponent(slug) : ''), location.href);
    } else {
      needs = linkNeeds(href, location.href);
    }
    if (!needs) return;
    if (needs.url) files.push({ index, name, isImage, ...needs });
    else if (!findTarget(needs.id, copy)) broken.push({ index, name, problem: `No heading “${needs.id.replace(USER_ID_PREFIX, '')}” here` });
  });

  // Each file once; its text only when a heading in it is wanted.
  const wanted = new Map();
  for (const { url, id } of files) wanted.set(url, wanted.get(url) || !!id);
  const targets = [...wanted].map(([url, text]) => ({ url, text }));
  const res = targets.length ? await askForFolder(undefined, 'mv-check-files', { targets }) : { files: [] };
  if (check !== _linkCheck) return;
  if (res.error) { status.textContent = folderMessage(res.error); return; }
  const answers = new Map(targets.map((t, i) => [t.url, res.files[i] || {}]));
  const copies = new Map();
  let unsure = 0;
  for (const { index, name, isImage, url, id } of files) {
    const { state, text } = answers.get(url);
    const file = MdNotes.relativeUrl(url, location.href).replace(/^\.\//, '');
    const shown = readable(file);
    if (state === 'missing') broken.push({ index, name, problem: `${isImage ? 'Picture' : 'File'} not found: ${shown}` });
    else if (state !== 'found') unsure++;
    else if (id && text !== undefined) {
      if (!copies.has(url)) copies.set(url, renderedCopy(text));
      if (!findTarget(id, copies.get(url))) broken.push({ index, name, problem: `No heading “${id}” in ${shown}` });
    }
  }

  broken.sort((a, b) => a.index - b.index);
  list.replaceChildren(...broken.map(b => brokenRow(b, links)));
  status.textContent = (broken.length ? `${broken.length} broken ${broken.length === 1 ? 'link' : 'links'} in this file.` : 'No broken links in this file.') +
    (unsure ? ` ${unsure} couldn't be checked.` : '');
}

const readable = path => { try { return decodeURIComponent(path); } catch { return path; } };

function brokenRow({ index, name, problem }, links) {
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  pickerCell(btn, 'bl-file', name);
  pickerCell(btn, 'bl-line', problem);
  btn.addEventListener('click', () => goToLink(links, index));
  li.append(btn);
  return li;
}

// Shows link number `index` of the checked copy: in the page, or selected in the
// editor when only that is showing. It is found by what it says and how many like
// it come before, since the page may have changed or have replaced a picture.
function goToLink(links, index) {
  const written = el => el.dataset.note || el.getAttribute('href') || el.getAttribute('src') || el.dataset.src || '';
  const text = written(links[index]);
  const before = links.slice(0, index).filter(el => written(el) === text).length;
  if (currentMode !== 'edit') {
    const same = [...document.querySelectorAll('#md-content :is(a, img, .img-broken)')].filter(el => !el.closest('svg') && written(el) === text);
    const el = same[Math.min(before, same.length - 1)];
    if (el) flashBlock(el.closest(TEXT_BLOCKS) || el);
    return;
  }
  const ta = document.getElementById('md-editor');
  let at = -1;
  for (let i = 0; i <= before; i++) {
    const next = ta.value.indexOf(text, at + 1);
    if (next === -1) break;
    at = next;
  }
  if (at === -1) return;
  ta.setSelectionRange(at, at + text.length);
  revealCaret(ta);
}
