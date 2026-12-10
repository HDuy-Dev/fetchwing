import test from 'node:test';
import assert from 'node:assert/strict';
import { isCanvasPaste, partitionFiles, tooBig, rejectMessage } from '../src/lib/image-input-rules.js';

const png = { type: 'image/png' };

test('isCanvasPaste takes an image only when no note or field is being edited', () => {
  assert.equal(isCanvasPaste({ editingNote: true, targetEditable: false, files: [png] }), false);
  assert.equal(isCanvasPaste({ editingNote: false, targetEditable: true, files: [png] }), false);
  assert.equal(isCanvasPaste({ editingNote: false, targetEditable: false, files: [] }), false);
  assert.equal(isCanvasPaste({ editingNote: false, targetEditable: false, files: [{ type: 'text/plain' }] }), false);
  assert.equal(isCanvasPaste({ editingNote: false, targetEditable: false, files: [png] }), true);
});

test('partitionFiles rejects files that are not images by name', () => {
  const a = { name: 'a.png', type: 'image/png' };
  const { images, rejected } = partitionFiles([a, { name: 'b.pdf', type: 'application/pdf' }]);
  assert.deepEqual(images, [a]);
  assert.deepEqual(rejected, [{ name: 'b.pdf', reason: 'type' }]);
});

test('tooBig is over 2 MB', () => {
  assert.equal(tooBig(2097152), false);
  assert.equal(tooBig(2097153), true);
});

test('rejectMessage lists each file and why', () => {
  assert.equal(rejectMessage([]), '');
  assert.equal(rejectMessage([{ name: 'b.pdf', reason: 'type' }, { name: 'c.png', reason: 'size' }]),
    "Couldn't add 2 files\nb.pdf — not an image\nc.png — over 2 MB after compressing");
  assert.equal(rejectMessage([{ name: 'b.pdf', reason: 'type' }]), "Couldn't add 1 file\nb.pdf — not an image");
});
