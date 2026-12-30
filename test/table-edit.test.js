'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { splitTableCells, parseMarkdown } = require('../parser.js');
globalThis.splitTableCells = splitTableCells; // a global in the page
const { findTable, formatTable, tableAction, stepCell, displayWidth } = require('../table-edit.js');

// `^` marks the caret.
const at = marked => findTable(marked.replace('^', ''), marked.indexOf('^'));
const run = (marked, action) => {
  const t = tableAction(at(marked), action);
  return t && formatTable(t).text;
};
const T = '| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |';

test('finds the table, the cell and the place in it', () => {
  const t = at('text\n\n| Name | Age |\n|:--|--:|\n| Ann | 4^2 |\n\nmore');
  assert.deepEqual(t.rows, [['Name', 'Age'], ['Ann', '42']]);
  assert.deepEqual([t.aligns, t.row, t.col, t.offset], [['left', 'right'], 1, 1, 1]);
  assert.deepEqual([at('| x^ | y |\n|--|--|').row, at('| x | y |\n|--|-^-|').row], [0, 0]);
  assert.deepEqual([at('^| x | y |\n|--|--|').col, at('| x | y |^\n|--|--|').col], [0, 1]);
});

test('is not fooled by other pipes', () => {
  assert.equal(at('a | b^\nc | d'), null);
  assert.equal(at('```\n| a^ | b |\n|--|--|\n```'), null);
  assert.equal(at('| a | b |\n|--|--|\n| 1 | 2 |\n\nafter^'), null);
  assert.equal(at('| a | b |\n|--|--|\nuse `x|y^`'), null);
  assert.ok(at('```\ncode\n```\n| a^ | b |\n|--|--|'));
});

test('lines up columns, wide characters included, and keeps the content', () => {
  assert.equal(displayWidth('漢字'), 4);
  assert.equal(displayWidth('Hướng'.normalize('NFD')), 5);
  assert.equal(formatTable(at('a^ | long header | c\n--|:-:|--:\n漢字 | x \\| y | 1\n`p|q` |')).text, [
    '| a     | long header |   c |',
    '| ----- | :---------: | --: |',
    '| 漢字  |   x \\| y    |   1 |',
    '| `p|q` |             |     |'].join('\n'));
  const once = formatTable(at(T.replace('a', 'a^'))).text;
  assert.equal(formatTable(findTable(once, 3)).text, once);
});

test('one long cell does not widen its column', () => {
  const text = formatTable(at(`| a^ | b |\n|--|--|\n| ${'x'.repeat(300)} | 2 |`)).text;
  assert.ok(text.split('\n')[0].length < 70);
});

test('keeps indents and quotes', () => {
  assert.equal(run('> | a^ | b |\n> |--|--|', 'row-below'), '> | a   | b   |\n> | --- | --- |\n> |     |     |');
});

test('rows: add, move, delete; the header stays', () => {
  const body = s => s && s.split('\n').slice(2).map(l => l.replace(/[| ]/g, ''));
  assert.deepEqual(body(run(T.replace('3', '3^'), 'row-above')), ['12', '', '34']);
  assert.deepEqual(body(run(T.replace('a', 'a^'), 'row-below')), ['', '12', '34']);
  assert.deepEqual(body(run(T.replace('3', '3^'), 'row-up')), ['34', '12']);
  assert.deepEqual(body(run(T.replace('1', '1^'), 'row-down')), ['34', '12']);
  assert.deepEqual(body(run(T.replace('3', '3^'), 'row-delete')), ['12']);
  for (const a of ['row-above', 'row-up', 'row-down', 'row-delete']) assert.equal(run(T.replace('a', 'a^'), a), null);
  assert.equal(run(T.replace('1', '1^'), 'row-up'), null);
  assert.equal(run(T.replace('3', '3^'), 'row-down'), null);
});

test('columns: add, move, delete, align', () => {
  const head = s => s && s.split('\n')[0];
  assert.equal(head(run(T.replace('b', 'b^'), 'col-left')), '| a   |     | b   |');
  assert.equal(head(run(T.replace('b', 'b^'), 'col-right')), '| a   | b   |     |');
  assert.equal(head(run(T.replace('b', 'b^'), 'col-back')), '| b   | a   |');
  assert.equal(run(T.replace('b', 'b^'), 'col-forward'), null);
  assert.equal(head(run(T.replace('b', 'b^'), 'col-delete')), '| a   |');
  assert.equal(run('| a^ |\n|--|', 'col-delete'), null);
  const right = run(T.replace('b', 'b^'), 'align-right');
  assert.equal(right.split('\n')[1], '| --- | --: |');
  assert.equal(formatTable(tableAction(findTable(right, right.indexOf('b')), 'align-right')).text.split('\n')[1], '| --- | --- |');
});

test('Tab goes through the cells and adds a row at the end', () => {
  const pos = (marked, back) => { const t = stepCell(at(marked), back); return t && [t.row, t.col, t.rows.length]; };
  assert.deepEqual(pos(T.replace('b', 'b^')), [1, 0, 3]);
  assert.deepEqual(pos(T.replace('4', '4^')), [3, 0, 4]);
  assert.deepEqual(pos(T.replace('1', '1^'), true), [0, 1, 3]);
  assert.equal(pos(T.replace('a', 'a^'), true), null);
});

test('renders tables without outer pipes, with escaped pipes, and after text', () => {
  const cells = src => [...parseMarkdown(src).matchAll(/<t[hd] [^>]*>(.*?)<\/t[hd]>/g)].map(m => m[1]);
  assert.deepEqual(cells('a | b\n--|--\nx | y'), ['a', 'b', 'x', 'y']);
  assert.deepEqual(cells('| a | b |\n|--|--|\n| x \\| y | `p\\|q` |'), ['a', 'b', 'x | y', '<code class="ic">p|q</code>']);
  assert.deepEqual(cells('| a | b |\n|--|--|\n| | 2 |'), ['a', 'b', '', '2']);
  assert.match(parseMarkdown('Some text\n| a | b |\n|--|--|\n| 1 | 2 |'), /^<p>Some text<\/p>\s*<div class="tbl-wrap">/);
  assert.equal(cells('`p\\|q` | no table').length, 0);
});
