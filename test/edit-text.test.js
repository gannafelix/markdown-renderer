'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { indentLines, changedPart } = require('../edit-text.js');

// `[` and `]` mark the selection.
const run = (marked, back) => {
  const start = marked.indexOf('[');
  const end = marked.indexOf(']') - 1;
  const r = indentLines(marked.replace(/[[\]]/g, ''), start, end, back);
  return r && r.text.slice(0, r.start) + '[' + r.text.slice(r.start, r.end) + ']' + r.text.slice(r.end);
};

test('indents every selected line and keeps the selection', () => {
  assert.equal(run('a\n[one\ntwo]\nb'), 'a\n[  one\n  two]\nb');
  assert.equal(run('o[ne\ntw]o'), '  o[ne\n  tw]o');
  assert.equal(run('[one\n]two'), '[  one\n]two');
  assert.equal(run('[one\n\ntwo]'), '[  one\n\n  two]');
  assert.equal(run('a [word] here'), '  a [word] here');
});

test('unindents by up to two spaces or a tab', () => {
  assert.equal(run('[    one\n two\n\tthree\nfour]', true), '[  one\ntwo\nthree\nfour]');
  assert.equal(run('  o[]ne', true), 'o[]ne');
  assert.equal(run(' [] one', true), '[]one');
  assert.equal(run('[one\ntwo]', true), null);
});

test('never loses text', () => {
  const text = 'one\n  two\n\n\tthree 🚀\r\nfour';
  for (let a = 0; a <= text.length; a++) {
    for (let b = a; b <= text.length; b++) {
      for (const back of [false, true]) {
        const r = indentLines(text, a, b, back);
        if (!r) continue;
        assert.equal(r.text.replace(/\s/g, ''), text.replace(/\s/g, ''));
        assert.ok(r.start >= 0 && r.start <= r.end && r.end <= r.text.length, `${a}-${b} ${back}`);
      }
    }
  }
});

test('changedPart finds the smallest change and keeps emoji whole', () => {
  assert.deepEqual(changedPart('a one b', 'a **one** b'), { start: 2, end: 5, text: '**one**' });
  assert.deepEqual(changedPart('aa', 'aaa'), { start: 2, end: 2, text: 'a' });
  assert.deepEqual(changedPart('x🚀y', 'x🚁y'), { start: 1, end: 3, text: '🚁' });
  assert.deepEqual(changedPart('abc', ''), { start: 0, end: 3, text: '' });
});
