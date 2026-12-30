/* global module */
// Text search that ignores case, accents and Markdown's emphasis marks. Pure
// functions (no chrome.*, no DOM), used by the page, by the service worker
// through `import`, and by the tests through require().
'use strict';

(() => {
  const ACCENTS = /[\u0300-\u036f]/g; // only these: other scripts' marks carry meaning
  const folded = new Map();

  // One UTF-16 unit in lower case without its accent; '' for an accent alone.
  function foldChar(c) {
    if (c < '\x80') return c.toLowerCase();
    let f = folded.get(c);
    if (f === undefined) {
      f = c.normalize('NFD').replace(ACCENTS, '').normalize('NFC').toLowerCase().charAt(0);
      if (f === 'đ') f = 'd';
      if (f === 'ς') f = 'σ';
      folded.set(c, f);
    }
    return f;
  }

  // Lower case without accents, so "huong dan" finds "Hướng dẫn". Keeps the
  // length of the string, so positions still fit the original.
  const foldText = s => Array.from({ length: s.length }, (_, i) => foldChar(s[i]) || s[i]).join('');

  const isSpace = c => c === ' ' || c === '\t' || c === '\r' || c === '\xa0';
  const isMark = c => c === '*' || c === '_' || c === '`' || c === '~';
  const isWordChar = c => c !== undefined && /[\p{L}\p{N}]/u.test(c);

  // The text as it is compared: folded, spaces and single line breaks as one
  // space (paragraphs are often wrapped by hand), blank lines as "\n", and
  // emphasis marks left out, except inside a word like snake_case.
  // `at[i]` is where character i came from.
  function simplify(source) {
    const at = new Uint32Array(source.length);
    let text = '';
    let gap = '';
    let gapAt = 0;
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (c === '\n') {
        let j = i + 1;
        while (isSpace(source[j]) || source[j] === '>') j++; // indents and quotes
        if (!gap) gapAt = i;
        gap = gap === '\n' || source[j] === '\n' || j >= source.length ? '\n' : ' ';
        i = j - 1;
        continue;
      }
      if (isSpace(c)) {
        if (!gap) { gap = ' '; gapAt = i; }
        continue;
      }
      if (isMark(c)) {
        let j = i + 1;
        while (isMark(source[j])) j++;
        if (!isWordChar(source[i - 1]) || !isWordChar(source[j])) { i = j - 1; continue; }
      }
      const f = foldChar(c);
      if (!f) continue;
      if (gap) {
        if (text) { at[text.length] = gapAt; text += gap; }
        gap = '';
      }
      at[text.length] = i;
      text += f;
    }
    return { text, at };
  }

  // Every place `query` (from simplifyQuery) is in simplify(source), as
  // { index, start, end }: `index` in the simplified text, the others in source.
  function findIn(simple, query, source) {
    const found = [];
    if (!query) return found;
    for (let i = simple.text.indexOf(query); i !== -1; i = simple.text.indexOf(query, i + query.length)) {
      let end = simple.at[i + query.length - 1] + 1;
      while (end < source.length && foldChar(source[end]) === '') end++; // its accents
      found.push({ index: i, start: simple.at[i], end });
    }
    return found;
  }

  const simplifyQuery = query => simplify(query).text;

  // Searches one file. Returns null, or { total, lines }: how many lines match,
  // and the first few as { line, text, marks }, with `line` counted from 0 and
  // `marks` the [start, end] ranges to highlight in `text`.
  const searchText = (source, simple, query, maxLines) => linesOf(source, findIn(simple, query, source), maxLines);

  // The same for places found some other way, { start, end } in order.
  function linesOf(source, found, maxLines = 5) {
    const lines = [];
    let total = 0;
    let line = 0;
    let from = 0;         // start of the current line
    let last = null;      // { from, to, hit } of the last matching line
    for (const m of found) {
      if (last && m.end <= last.to) { // same line again
        if (last.hit) last.hit.marks.push([m.start, m.end]);
        continue;
      }
      for (let nl = source.indexOf('\n', from); nl !== -1 && nl < m.start; nl = source.indexOf('\n', from)) {
        line++;
        from = nl + 1;
      }
      let to = source.indexOf('\n', m.end);
      if (to === -1) to = source.length;
      total++;
      last = { from, to, hit: total <= maxLines ? { line, marks: [[m.start, m.end]] } : null };
      if (last.hit) lines.push(Object.assign(last.hit, { from, to }));
    }
    return total ? { total, lines: lines.map(h => excerpt(source, h)) } : null;
  }

  // The part of a line to show: from a little before the first match, with the
  // line breaks and wide gaps of the source closed up.
  function excerpt(source, { line, marks, from, to }) {
    const BEFORE = 40;
    const LENGTH = 240;
    while (from < marks[0][0] && /\s/.test(source[from])) from++;
    let start = from;
    if (marks[0][0] - from > BEFORE) {
      start = marks[0][0] - BEFORE;
      const space = source.indexOf(' ', start); // begin at a word
      if (space !== -1 && space < marks[0][0]) start = space + 1;
      else if (/[\udc00-\udfff]/.test(source[start])) start++;
    }
    const end = Math.min(to, Math.max(start + LENGTH, marks[0][1]));
    const lead = start > from ? '…' : '';
    let text = lead;
    const pos = new Map();
    for (let i = start; i <= end; i++) {
      pos.set(i, text.length);
      if (i === end) break;
      if (!/\s/.test(source[i])) text += source[i];
      else if (!text.endsWith(' ')) text += ' ';
    }
    return {
      line,
      text: text.trimEnd() + (end < to ? '…' : ''),
      marks: marks.filter(([s]) => s < end).map(([s, e]) => [pos.get(s), pos.get(Math.min(e, end))]),
    };
  }

  // Of the matches `found` in the rendered text, the one most like match `m` of
  // the source: the longest equal text around it, then the nearest position.
  function closestMatch(rendered, found, simple, m, length) {
    const REACH = 80;
    let best = -1;
    let bestScore = -1;
    found.forEach((f, i) => {
      let before = 1;
      while (before <= REACH && f.index - before >= 0 && m.index - before >= 0 &&
        rendered.text[f.index - before] === simple.text[m.index - before]) before++;
      let after = 0;
      while (after < REACH && f.index + length + after < rendered.text.length &&
        rendered.text[f.index + length + after] === simple.text[m.index + length + after]) after++;
      const distance = Math.abs(f.index / rendered.text.length - m.index / simple.text.length);
      const score = before + after - distance; // distance is below 1: a tie-break
      if (score > bestScore) { best = i; bestScore = score; }
    });
    return best;
  }

  // Searches `files` ({ name, url }) in order. `read(url)` gives a file, or null
  // when it can't be read; `match(doc, file)` what linesOf() does. `onHits` gets the
  // matching files of each batch. Returns { partial, more }: some files were not
  // searched; there are more matching files than `maxFiles`.
  async function searchFiles(files, match, read, onHits, { maxFiles = 100, atOnce = 16, stop = () => false } = {}) {
    let partial = false;
    let count = 0;
    for (let i = 0; i < files.length; i += atOnce) {
      if (stop()) return { partial: true, more: false };
      const hits = [];
      await Promise.all(files.slice(i, i + atOnce).map(async (file, n) => {
        const doc = await read(file.url);
        if (!doc) { partial = true; return; }
        const hit = match(doc, file);
        if (hit) hits[n] = { name: file.name, url: file.url, ...hit };
      }));
      if (stop()) return { partial: true, more: false };
      const inOrder = hits.filter(Boolean);
      const shown = inOrder.slice(0, maxFiles - count);
      count += shown.length;
      if (shown.length) onHits(shown);
      if (inOrder.length > shown.length) return { partial, more: true };
    }
    return { partial, more: false };
  }

  const api = { foldText, isWordChar, simplify, simplifyQuery, findIn, linesOf, searchText, closestMatch, searchFiles };
  globalThis.MdSearch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
