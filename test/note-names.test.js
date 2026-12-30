'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { indexFiles, resolveNote, relativeUrl, noteTarget, findLinksTo } = require('../note-names.js');
const { parseMarkdown } = require('../parser.js');

const ROOT = 'file:///C:/notes/';
const url = path => ROOT + path.split('/').map(encodeURIComponent).join('/');
const PATHS = ['Home.md', 'Plan.md', 'C# tips.md', 'work/Plan.md', 'work/Hướng dẫn.markdown', 'work/a/Plan.md', 'home/x.md'];
const files = PATHS.map(p => ({ name: p.split('/').pop(), url: url(p) }));
const index = indexFiles(files, ROOT);
const go = (target, from = 'Home.md') => {
  const r = resolveNote(target, index, url(from));
  return r && decodeURIComponent(r.file.url).slice(ROOT.length) + (r.heading ? '#' + r.heading : '');
};

test('finds a file by name: own folder first, then the nearest', () => {
  assert.equal(go('Plan'), 'Plan.md');
  assert.equal(go('plan.md', 'work/a/Plan.md'), 'work/a/Plan.md');
  assert.equal(go('Plan', 'work/Plan.md'), 'work/Plan.md');
  assert.equal(go('Plan', 'home/x.md'), 'Plan.md');
  assert.equal(go('HƯỚNG DẪN'.normalize('NFD')), 'work/Hướng dẫn.markdown');
  assert.equal(go('Nothing'), null);
  assert.equal(go('lan'), null);
});

test('folders, relative paths, headings, and # in a name', () => {
  assert.equal(go('a/Plan'), 'work/a/Plan.md');
  assert.equal(go('work/Plan', 'work/a/Plan.md'), 'work/Plan.md');
  assert.equal(go('../Plan', 'work/a/Plan.md'), 'work/Plan.md');
  assert.equal(go('../../../../Plan', 'work/a/Plan.md'), null);
  assert.equal(go('Plan#Next steps'), 'Plan.md#Next steps');
  assert.equal(go('C# tips'), 'C# tips.md');
  assert.equal(go('C# tips#One'), null); // "C" is not a file
  assert.equal(go('#Heading'), null);
});

test('noteTarget gives the shortest way back to each file, from each file', () => {
  for (const from of PATHS) {
    for (const file of files) {
      const target = noteTarget(file, index, url(from));
      assert.equal(resolveNote(target, index, url(from)).file, file, `${file.url} from ${from}: ${target}`);
    }
  }
  assert.equal(noteTarget(files[1], index, url('home/x.md')), 'Plan');
  assert.equal(noteTarget(files[3], index, url('Home.md')), 'work/Plan');
  assert.equal(noteTarget(files[1], index, url('work/Plan.md')), '../Plan');
  const odd = { name: 'a[1].md', url: url('a[1].md') };
  assert.equal(noteTarget(odd, indexFiles([odd], ROOT), url('Home.md')), null);
});

test('relativeUrl', () => {
  assert.equal(relativeUrl(url('work/a/Plan.md'), url('home/x.md')), '../work/a/Plan.md');
  assert.equal(relativeUrl(url('C# tips.md'), url('Home.md')), './C%23%20tips.md');
  assert.equal(relativeUrl('file:///D:/x.md', url('Home.md')), 'file:///D:/x.md');
});

test('findLinksTo finds every kind of link, but not in code', () => {
  const at = (src, target, from = 'Home.md') => findLinksTo(src, url(from), url(target), index).map(r => src.slice(r.start, r.end));
  assert.deepEqual(at('See [[Plan]], [p](Plan.md#x "t") and [[work/Plan|w]].\n\n[r]: ./Plan.md\n', 'Plan.md'), ['[[Plan]]', '[p](Plan.md#x "t")', '[r]: ./Plan.md']);
  assert.deepEqual(at('| [[work/Plan\\|w]] |', 'work/Plan.md'), ['[[work/Plan\\|w]]']);
  assert.deepEqual(at('[x](<work/Hướng dẫn.markdown>) [y](work/H%C6%B0%E1%BB%9Bng%20d%E1%BA%ABn.markdown)', 'work/Hướng dẫn.markdown').length, 2);
  assert.deepEqual(at('`[[Plan]]`\n\n```\n[[Plan]]\n```\n\n[[Plan]]', 'Plan.md').length, 1);
  assert.deepEqual(at('[a](https://x.com/Plan.md) [b](Plan) [[Plan]](u)', 'Plan.md'), []);
});

test('findLinksTo reads hostile text in little time', () => {
  const start = Date.now();
  for (const s of ['[](', '[](a ', '[[a', '[a](<', '[a]: ']) findLinksTo(s.repeat(100000), url('Home.md'), url('Plan.md'), index);
  findLinksTo('`'.repeat(200000) + '\nx', url('Home.md'), url('Plan.md'), index);
  findLinksTo('```\nx\n'.repeat(50000), url('Home.md'), url('Plan.md'), index);
  assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
});

const link = src => parseMarkdown(src).replace(/^<p>|<\/p>$/g, '');

test('renders note links', () => {
  assert.equal(link('[[My file]]'), '<a class="note-link" href="./My%20file.md" data-note="My file">My file</a>');
  assert.equal(link('[[a/b.md#Next steps|see *it*]]'), '<a class="note-link" href="./a/b.md#next-steps" data-note="a/b.md#Next steps">see <em>it</em></a>');
  assert.equal(link('[[#Next steps]]'), '<a class="note-link" href="#user-content-next-steps">Next steps</a>');
  assert.match(link('[[my_file_name]] and _x_'), />my_file_name<\/a> and <em>x<\/em>/);
  assert.match(parseMarkdown('| a |\n|--|\n| [[x\\|y]] |'), /data-note="x">y<\/a><\/td>/);
});

test('leaves other brackets alone', () => {
  for (const s of ['[[ -f x ]]', '![[pic.png]]', '[[]]', '[[a\nb]]']) assert.doesNotMatch(link(s), /<a/);
  assert.equal(link('`[[x]]`'), '<code class="ic">[[x]]</code>');
  assert.doesNotMatch(link('[[1]](https://x.com)'), /note-link/);
});

test('a note link cannot smuggle in markup', () => {
  assert.doesNotMatch(link('[["><img src=x onerror=alert(1)>]]'), /<img/);
  assert.match(link('[[javascript:alert(1)]]'), /href="\.\/javascript%3Aalert\(1\)\.md"/);
});
