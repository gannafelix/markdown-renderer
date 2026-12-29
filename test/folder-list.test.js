'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { folderOf, isInside, parentOf, rootFor, parseListing, visibleEntries } = require('../folder-list.js');

const DOCS = 'file:///C:/docs/';

// Captured from Chrome 159 on Windows (path shortened).
const PAGE = String.raw`<script>start("C:\\docs\\");</script>
<script>onHasParentDirectory();</script>
<script>addRow("empty","empty",1,0,"0 B",1798501815,"12/28/26, 3:50:15 PM");</script>
<script>addRow("node_modules","node_modules",1,0,"0 B",1798501815,"12/28/26, 3:50:15 PM");</script>
<script>addRow("sub dir","sub%20dir",1,0,"0 B",1798501815,"12/28/26, 3:50:15 PM");</script>
<script>addRow(".hidden.md",".hidden.md",0,4,"4 B",1798501815,"12/28/26, 3:50:15 PM");</script>
<script>addRow("10-deploy.md","10-deploy.md",0,4,"4 B",1798501815,"12/28/26, 3:50:15 PM");</script>
<script>addRow("2-setup.md","2-setup.md",0,4,"4 B",1798501815,"12/28/26, 3:50:15 PM");</script>
<script>addRow("c# 100% & 'q' [x].MD","c%23%20100%25%20&%20'q'%20%5Bx%5D.MD",0,4,"4 B",1798501815,"12/28/26, 3:50:15 PM");</script>
<script>addRow("note.txt","note.txt",0,4,"4 B",1798501815,"12/28/26, 3:50:15 PM");</script>
<script>addRow("tiếng Việt.md","ti%E1%BA%BFng%20Vi%E1%BB%87t.md",0,4,"4 B",1798501815,"12/28/26, 3:50:15 PM");</script>`;
const page = rows => `<script>start("C:\\\\docs\\\\");</script>\n${rows}`;

test('parseListing reads names, links and folders', () => {
  const entries = parseListing(PAGE, DOCS);
  assert.equal(entries.length, 9);
  assert.deepEqual(entries[2], { name: 'sub dir', url: DOCS + 'sub%20dir/', dir: true });
  const odd = entries.find(e => e.name.startsWith('c#'));
  assert.equal(new URL(odd.url).hash, '');
  assert.equal(decodeURIComponent(new URL(odd.url).pathname), "/C:/docs/c# 100% & 'q' [x].MD");
});

test('visibleEntries keeps folders and Markdown, folders first, numbers in order', () => {
  assert.deepEqual(visibleEntries(parseListing(PAGE, DOCS)).map(e => e.name),
    ['empty', 'sub dir', '2-setup.md', '10-deploy.md', "c# 100% & 'q' [x].MD", 'tiếng Việt.md']);
});

test('an empty folder is an empty list; an unknown page is null', () => {
  assert.deepEqual(parseListing(page('<script>onHasParentDirectory();</script>'), DOCS), []);
  assert.equal(parseListing('<html><body>300: file:///C:/docs/</body></html>', DOCS), null);
  assert.equal(parseListing('', DOCS), null);
});

test('rows that are not direct children are dropped', () => {
  const html = page('addRow("..","..",1,0,"","","");addRow("x.md","../x.md",0,0,"","","");addRow("y.md","a/y.md",0,0,"","","");');
  assert.deepEqual(parseListing(html, DOCS), []);
});

test('a name with a colon is not read as a URL scheme', () => {
  const [e] = parseListing(page('addRow("a:b.md","a:b.md",0,0,"","","");'), 'file:///home/me/');
  assert.equal(e.url, 'file:///home/me/a:b.md');
});

test('isInside accepts the folder itself and folders below it', () => {
  assert.equal(isInside(DOCS, DOCS), true);
  assert.equal(isInside(DOCS + 'sub%20dir/', DOCS), true);
  assert.equal(isInside(DOCS + 'sub dir/', DOCS), true);
});

test('isInside refuses everything else', () => {
  for (const bad of [
    'file:///C:/', 'file:///C:/docs-private/', DOCS + '../other/', DOCS + '%2e%2e/other/',
    DOCS + '..%2fother/', DOCS + '..%5Cother/', DOCS + '..\\other\\', DOCS + 'a.md', DOCS + '%zz/',
    'file://server/C:/docs/', 'https://example.com/C:/docs/', '', null, undefined, 5,
  ]) assert.equal(isInside(bad, DOCS), false, String(bad));
});

test('parentOf goes up one level and stops at a drive, "/" or a share', () => {
  assert.equal(parentOf('file:///C:/a/b/'), 'file:///C:/a/');
  assert.equal(parentOf('file:///C:/a/'), 'file:///C:/');
  assert.equal(parentOf('file:///home/'), 'file:///');
  assert.equal(parentOf('file://server/share/x/'), 'file://server/share/');
  for (const top of ['file:///C:/', 'file:///', 'file://server/share/']) assert.equal(parentOf(top), null, top);
});

test('folderOf only accepts local Markdown files', () => {
  assert.equal(folderOf('file:///C:/docs/a.md?x=1#part'), DOCS);
  for (const bad of ['file:///C:/docs/a.html', 'https://example.com/a.md', DOCS, '']) assert.equal(folderOf(bad), null, bad);
});

test('rootFor keeps the remembered folder only while the page is inside it', () => {
  assert.equal(rootFor(DOCS + 'sub/b.md', DOCS), DOCS);
  assert.equal(rootFor('file:///C:/other/o.md', DOCS), 'file:///C:/other/');
  assert.equal(rootFor(DOCS + 'a.md', undefined), DOCS);
  assert.equal(rootFor('https://example.com/a.md', DOCS), null);
});
