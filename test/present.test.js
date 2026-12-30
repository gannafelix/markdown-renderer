'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { slideRanges } = require('../present.js');

const slides = s => slideRanges(s.split(' ')).map(r => r.join(','));

test('rules separate slides, and headings then do not', () => {
  assert.deepEqual(slides('H1 P HR H2 P H2 UL HR P'), ['0,1', '3,4,5,6', '8']);
  assert.deepEqual(slides('HR P HR HR P HR'), ['1', '4']);
});

test('without rules, headings of levels 1 and 2 start slides', () => {
  assert.deepEqual(slides('P H1 P H2 P H3 P H2'), ['0', '1,2', '3,4,5,6', '7']);
  assert.deepEqual(slides('H3 P H4 P H3 P'), ['0,1,2,3', '4,5']);
  assert.deepEqual(slides('P UL PRE'), ['0,1,2']);
});

test('no blocks, no slides', () => {
  assert.deepEqual(slideRanges([]), []);
  assert.deepEqual(slideRanges(['HR']), []);
});
