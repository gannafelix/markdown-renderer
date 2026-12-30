'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { foldText } = require('../search-text.js'); // before quick-open.js, which uses it
const { matchFiles } = require('../quick-open.js');
const { findFiles } = require('../folder-list.js');

const files = paths => paths.map(p => ({ name: p.split('/').pop(), dir: p.slice(0, p.lastIndexOf('/') + 1) }));
const find = (q, paths) => matchFiles(q, files(paths)).map(m => m.file.dir + m.file.name);

test('ignores case and accents, and keeps the length', () => {
  assert.equal(foldText('Hướng Dẫn ĐÃ'), 'huong dan da');
  assert.equal(foldText('İ😀ß').length, 'İ😀ß'.length);
  assert.deepEqual(find('huong dan', ['a.md', 'Hướng dẫn.md']), ['Hướng dẫn.md']);
  assert.deepEqual(find('한글', ['한글.md', '하가.md']), ['한글.md']);
  assert.deepEqual(find('HƯỚNG'.normalize('NFD'), ['Hướng dẫn.md']), ['Hướng dẫn.md']);
});

test('best matches first: start, word start, inside, folder, scattered letters', () => {
  assert.deepEqual(
    find('set', ['s-e-t.md', 'set/x.md', 'reset.md', 'my-set.md', 'setup.md', 'none.md']),
    ['setup.md', 'my-set.md', 'reset.md', 'set/x.md', 's-e-t.md']);
});

test('equal matches keep their order, so recent files stay on top', () => {
  assert.deepEqual(find('a', ['ab.md', 'aa.md', 'a.md']), ['ab.md', 'aa.md', 'a.md']);
});

test('every word must match, in any order; slashes match folders', () => {
  const all = ['guide/setup.md', 'api/setup.md', 'guide/api.md'];
  assert.deepEqual(find('setup guide', all), ['guide/setup.md']);
  assert.deepEqual(find('guide/set', all), ['guide/setup.md']);
  assert.deepEqual(find('guide\\set', all), ['guide/setup.md']);
  assert.deepEqual(find('zzz', all), []);
});

test('marks the matched letters of the name', () => {
  const [m] = matchFiles('dan', files(['Hướng dẫn.md']));
  assert.deepEqual([...m.marks], [6, 7, 8]);
});

// A folder tree as nested objects; `null` can't be read.
function fakeList(tree, seen = []) {
  return async url => {
    seen.push(url);
    const node = url.split('/').filter(Boolean).reduce((n, k) => n && n[k], tree);
    return node ? Object.keys(node).map(k => ({ name: k, dir: node[k] !== 1, url: url + k + (node[k] !== 1 ? '/' : '') })) : null;
  };
}

test('findFiles goes through subfolders, nearest first', async () => {
  const list = fakeList({ r: { a: { deep: { 'x.md': 1 }, 'y.md': 1 }, b: {}, 'z.md': 1 } });
  assert.deepEqual(await findFiles('r/', list), {
    files: [{ name: 'z.md', url: 'r/z.md' }, { name: 'y.md', url: 'r/a/y.md' }, { name: 'x.md', url: 'r/a/deep/x.md' }],
    partial: false,
  });
});

test('findFiles skips unreadable folders and says so', async () => {
  const r = await findFiles('r/', fakeList({ r: { locked: null, 'z.md': 1 } }));
  assert.deepEqual(r.files.map(f => f.name), ['z.md']);
  assert.equal(r.partial, true);
});

test('findFiles stops at its limits', async () => {
  const wide = Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['d' + i, { 'f.md': 1 }]));
  const seen = [];
  const few = await findFiles('r/', fakeList({ r: wide }, seen), { maxFolders: 10 });
  assert.equal(seen.length, 10);
  assert.equal(few.files.length, 9);
  assert.equal(few.partial, true);
  const capped = await findFiles('r/', fakeList({ r: wide }), { maxFiles: 5 });
  assert.equal(capped.files.length, 5);
  assert.equal(capped.partial, true);
  const late = await findFiles('r/', fakeList({ r: wide }), { timeUp: () => true });
  assert.deepEqual(late, { files: [], partial: true });
});
