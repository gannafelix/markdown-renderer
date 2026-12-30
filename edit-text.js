/* global module, frInsert */
// Changing the editor's text so that Ctrl+Z can undo it, and indenting lines.
// Setting a textarea's value directly would throw its undo history away.
'use strict';

// Indents, or with `back` unindents, every line the selection touches. Returns the
// new text and selection, or null when there is nothing to change.
function indentLines(value, start, end, back) {
  const from = value.lastIndexOf('\n', start - 1) + 1;
  // A selection that ends right after a line break doesn't include the next line.
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const nl = value.indexOf('\n', last);
  const to = nl === -1 ? value.length : nl;
  let newStart = start;
  let newEnd = end;
  let at = from;
  const lines = value.slice(from, to).split('\n').map(line => {
    const cut = back ? line.match(/^(?: {1,2}|\t)?/)[0].length : 0;
    const add = !back && line.trim() ? '  ' : ''; // blank lines stay empty
    const move = pos => (pos <= at && !(pos === at && add && start === end) ? 0 : add.length - Math.min(cut, pos - at));
    newStart += move(start);
    newEnd += move(end);
    at += line.length + 1;
    return add + line.slice(cut);
  });
  const text = value.slice(0, from) + lines.join('\n') + value.slice(to);
  return text === value ? null : { text, start: newStart, end: newEnd };
}

// The part of `a` that `b` replaces: { start, end, text }.
function changedPart(a, b) {
  const most = Math.min(a.length, b.length);
  let start = 0;
  while (start < most && a[start] === b[start]) start++;
  let same = 0;
  while (same < most - start && a[a.length - 1 - same] === b[b.length - 1 - same]) same++;
  // Not between the halves of an emoji.
  if (start && /[\ud800-\udbff]/.test(a[start - 1])) start--;
  if (same && /[\udc00-\udfff]/.test(a[a.length - same])) same--;
  return { start, end: a.length - same, text: b.slice(start, b.length - same) };
}

// Gives the editor new text and a selection, as one step for Ctrl+Z. The preview,
// word count and draft follow from the input event.
function editText(ta, text, start, end = start) {
  if (ta.value !== text) {
    const part = changedPart(ta.value, text);
    frInsert(ta, part.start, part.end, part.text);
  }
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(start, end);
}

if (typeof module !== 'undefined' && module.exports) module.exports = { indentLines, changedPart };
