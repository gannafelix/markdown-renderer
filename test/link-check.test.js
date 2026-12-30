'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { linkNeeds } = require('../link-check.js');

const FROM = 'file:///C:/docs/a.md';
const needs = href => linkNeeds(href, FROM);

test('files, with the heading for Markdown files only', () => {
  assert.deepEqual(needs('b.md'), { url: 'file:///C:/docs/b.md', id: '' });
  assert.deepEqual(needs('../x/b%20c.md?v=1#C%C3%A0i'), { url: 'file:///C:/x/b%20c.md', id: 'Cài' });
  assert.deepEqual(needs('b.pdf#page=2'), { url: 'file:///C:/docs/b.pdf', id: '' });
});

test('places in the same document', () => {
  assert.deepEqual(needs('#two'), { id: 'two' });
  assert.deepEqual(needs('a.md#two'), { id: 'two' });
  for (const href of ['#', '#top', 'a.md']) assert.equal(needs(href), null);
});

test('never the web or another computer', () => {
  for (const href of ['https://x.com/a.md', '//evil.example/x.md', 'file://evil/share/x.md', 'mailto:a@b.c', 'data:image/png;base64,AA', '', null, 'http://[']) {
    assert.equal(needs(href), null, href);
  }
  assert.deepEqual(linkNeeds('b.md', 'file://server/share/a.md'), { url: 'file://server/share/b.md', id: '' });
});
