'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { simplify, simplifyQuery, findIn, searchText, closestMatch, searchFiles } = require('../search-text.js');

const search = (source, query, max) => searchText(source, simplify(source), simplifyQuery(query), max);
// The highlighted text of each line found.
const marked = (source, query) => {
  const r = search(source, query);
  return r && r.lines.map(l => l.marks.map(([a, b]) => l.text.slice(a, b)));
};

test('ignores case and accents, composed or not', () => {
  const vi = 'Xem Hướng Dẫn cài đặt';
  assert.deepEqual(marked(vi, 'huong dan'), [['Hướng Dẫn']]);
  assert.deepEqual(marked(vi.normalize('NFD'), 'hướng dẫn'), [['Hướng Dẫn'.normalize('NFD')]]);
  assert.deepEqual(marked(vi, 'DAT'), [['đặt']]);
});

test('keeps scripts whose marks carry meaning apart', () => {
  assert.equal(marked('하가', '한글'), null);
  assert.deepEqual(marked('이 한글 문서', '한글'), [['한글']]);
  assert.equal(marked('का', 'की'), null);
  assert.deepEqual(marked('ΟΔΟΣ', 'οδος'), [['ΟΔΟΣ']]);
});

test('finds a phrase through emphasis marks, as it is read on the page', () => {
  assert.deepEqual(marked('Use **bold** text and `code` here', 'bold text and code'), [['bold** text and `code']]);
  assert.deepEqual(marked('a snake_case name', 'snake_case'), [['snake_case']]);
  assert.equal(marked('a snake_case name', 'snakecase'), null);
  assert.equal(search('some text', '**'), null);
});

test('finds a phrase across a wrapped line, not across paragraphs', () => {
  const r = search('one\nthe quick\nbrown fox\n', 'quick brown');
  assert.deepEqual(r, { total: 1, lines: [{ line: 1, text: 'the quick brown fox', marks: [[4, 15]] }] });
  assert.equal(search('> the quick\r\n> brown fox', 'quick brown').total, 1);
  assert.equal(search('the quick\n\nbrown fox', 'quick brown'), null);
  assert.equal(search('the quick\r\n  \r\nbrown fox', 'quick brown'), null);
});

test('one result per line, with every match on it; counts lines not shown', () => {
  const r = search('a cat, a cat\n\ncat\n\nx\n\ncat', 'cat', 2);
  assert.equal(r.total, 3);
  assert.deepEqual(r.lines.map(l => [l.line, l.marks.length]), [[0, 2], [2, 1]]);
  assert.equal(search('cat\r\ncat\r\ncat', 'cat').lines[2].line, 2);
});

test('long lines are cut around the match', () => {
  const r = search('word '.repeat(100) + 'needle' + ' tail'.repeat(100), 'needle').lines[0];
  assert.ok(r.text.length < 260 && r.text.startsWith('…word') && r.text.endsWith('…'));
  assert.equal(r.text.slice(...r.marks[0]), 'needle');
  const solid = search('x'.repeat(5000) + 'needle' + 'x'.repeat(5000), 'needle').lines[0];
  assert.equal(solid.text.slice(...solid.marks[0]), 'needle');
  const long = search('y'.repeat(400), 'y'.repeat(300)).lines[0];
  assert.equal(long.marks[0][1] - long.marks[0][0], 300);
});

test('closestMatch picks the same place in the rendered text', () => {
  const source = '# Setup\n\nRun it now.\n\n[x](run.md)\n\nThen **run** it twice.\n\nRun it now.';
  const page = 'Setup\n\nRun it now.\n\nx\n\nThen run it twice.\n\nRun it now.';
  const q = simplifyQuery('run');
  const s = simplify(source), p = simplify(page);
  const inSource = findIn(s, q, source), inPage = findIn(p, q, page);
  const pick = i => closestMatch(p, inPage, s, inSource[i], q.length);
  assert.deepEqual([pick(0), pick(2), pick(3)], [0, 1, 2]);
});

const docs = { a: 'cat', b: null, c: 'dog', d: 'cat cat', e: 'cat' };
const files = Object.keys(docs).map(k => ({ name: k, url: k }));
const read = async url => {
  await new Promise(r => setTimeout(r, url === 'a' ? 10 : 0));
  return docs[url] === null ? null : { source: docs[url], simple: simplify(docs[url]) };
};

const cat = doc => searchText(doc.source, doc.simple, 'cat');

test('searchFiles keeps the order and says what it left out', async () => {
  const got = [];
  const r = await searchFiles(files, cat, read, hits => got.push(...hits.map(h => h.name)));
  assert.deepEqual([got, r], [['a', 'd', 'e'], { partial: true, more: false }]);
});

test('searchFiles stops at its limit, and when told to', async () => {
  const got = [];
  const add = hits => got.push(...hits.map(h => h.name));
  assert.equal((await searchFiles(files, cat, read, add, { maxFiles: 2, atOnce: 1 })).more, true);
  assert.deepEqual(got, ['a', 'd']);
  let calls = 0;
  await searchFiles(files, cat, read, () => assert.fail('stopped'), { atOnce: 1, stop: () => ++calls > 1 });
});
