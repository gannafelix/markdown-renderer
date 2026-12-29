'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { imageNames, pastedImages } = require('../paste-images.js');

const first = (n, file, doc) => {
  const names = imageNames(file, doc);
  return Array.from({ length: n }, () => names.next().value);
};
const png = name => ({ name, type: 'image/png' });

test('screenshots are numbered after the document', () => {
  assert.deepEqual(first(2, png('image.png'), 'Setup guide.md'), ['Setup-guide-1.png', 'Setup-guide-2.png']);
  assert.deepEqual(first(1, png('image.png'), 'Hướng dẫn (v2).md'), ['Hướng-dẫn-v2-1.png']);
  assert.deepEqual(first(1, png('image.png'), '!!!.md'), ['image-1.png']);
});

test('files keep their own name, made safe for a link', () => {
  assert.deepEqual(first(3, png('My photo (1).PNG'), 'a.md'), ['My-photo-1.png', 'My-photo-1-2.png', 'My-photo-1-3.png']);
  assert.deepEqual(first(1, png('../../x/evil.png'), 'a.md'), ['x-evil.png']);
  assert.deepEqual(first(1, { name: 'pic.jpeg', type: 'image/jpeg' }, 'a.md'), ['pic.jpg']);
});

test('text wins over the picture Office adds, but not over a copied file', () => {
  assert.equal(pastedImages([png('image.png')], 'A cell').length, 0);
  assert.equal(pastedImages([png('photo.png')], 'photo.png').length, 1);
  assert.equal(pastedImages([png('image.png'), { name: 'a.md', type: 'text/markdown' }]).length, 1);
});
