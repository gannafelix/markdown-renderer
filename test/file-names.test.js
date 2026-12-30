'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { indexFiles, findLinksTo } = require('../note-names.js'); // a global in the page
const { readName, freeNames, retargetLinks } = require('../file-names.js');

test('readName: folders, extension, and what is not allowed', () => {
  assert.deepEqual(readName('ideas/ Ghi chú '), { parts: ['ideas'], name: 'Ghi chú.md' });
  assert.deepEqual(readName('a.markdown'), { parts: [], name: 'a.markdown' });
  assert.deepEqual(readName('v1.2'), { parts: [], name: 'v1.2.md' });
  for (const bad of ['', '  ', 'a//b', '/a', '../a', '.hidden', 'a.', 'a:b', 'a?', 'con', 'NUL.md', 'a[1]', 'c#', 'a\u0000b', 'x'.repeat(121)]) {
    assert.ok(readName(bad).error, JSON.stringify(bad));
  }
  assert.ok(readName('a/b', { folders: false }).error);
});

test('freeNames', () => {
  const names = freeNames('a.md');
  assert.deepEqual([names.next().value, names.next().value, names.next().value], ['a.md', 'a 2.md', 'a 3.md']);
});

const ROOT = 'file:///C:/n/';
const url = p => ROOT + p.split('/').map(encodeURIComponent).join('/');
const list = paths => paths.map(p => ({ name: p.split('/').pop(), url: url(p) }));
function rename(source, from, old, now, paths) {
  const files = list(paths);
  const file = { name: now.split('/').pop(), url: url(now) };
  const newFiles = files.map(f => (f.url === url(old) ? file : f));
  const out = retargetLinks(source, url(from), url(old), file, indexFiles(files, ROOT), indexFiles(newFiles, ROOT));
  // Every link that led to the old file leads to the new one.
  assert.equal(findLinksTo(out, url(from), url(now), indexFiles(newFiles, ROOT)).length, findLinksTo(source, url(from), url(old), indexFiles(files, ROOT)).length);
  return out;
}

test('retargetLinks changes only the file part of each link', () => {
  const paths = ['a.md', 'Old.md', 'sub/x.md'];
  assert.equal(rename('[[Old]] [[ old.md |text]] [[Old#Part|t]] [m](Old.md#h "T") [n](./Old.md?x)\n\n[r]: <Old.md>\n`[[Old]]` [[a]]', 'a.md', 'Old.md', 'Tên mới.md', paths),
    '[[Tên mới]] [[ Tên mới |text]] [[Tên mới#Part|t]] [m](T%C3%AAn%20m%E1%BB%9Bi.md#h "T") [n](./T%C3%AAn%20m%E1%BB%9Bi.md?x)\n\n[r]: <T%C3%AAn%20m%E1%BB%9Bi.md>\n`[[Old]]` [[a]]');
  assert.equal(rename('[up](../Old.md) | [[Old\\|t]] |', 'sub/x.md', 'Old.md', 'New.md', paths), '[up](../New.md) | [[New\\|t]] |');
});

test('retargetLinks keeps meaning the right file when names repeat', () => {
  const paths = ['a.md', 'Old.md', 'New.md', 'sub/Old.md', 'sub/x.md'];
  assert.equal(rename('[[sub/Old]] [[Old]]', 'a.md', 'sub/Old.md', 'sub/New.md', paths), '[[sub/New]] [[Old]]');
  assert.equal(rename('[[Old]]', 'sub/x.md', 'sub/Old.md', 'sub/New.md', paths), '[[New]]');
});

test('a # in the old name', () => {
  const paths = ['a.md', 'C# tips.md'];
  assert.equal(rename('[[C# tips]] [x](C%23%20tips.md#one)', 'a.md', 'C# tips.md', 'Tips.md', paths), '[[Tips]] [x](Tips.md#one)');
});
