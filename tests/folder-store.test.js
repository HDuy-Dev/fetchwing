import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFolderStore } from '../src/lib/folder-store.js';

const memoryArea = () => {
  const data = {};
  return { get: async (key) => (key in data ? { [key]: data[key] } : {}), set: async (obj) => Object.assign(data, obj) };
};

test('list is empty on a fresh area', async () => {
  assert.deepEqual(await createFolderStore(memoryArea()).list(), []);
});

test('add stores the cleaned name once, ignoring case', async () => {
  const store = createFolderStore(memoryArea());
  assert.deepEqual(await store.add('  Checkout   flows ', []), { ok: true, name: 'Checkout flows' });
  assert.deepEqual(await store.add('checkout FLOWS', []), { ok: false, error: 'exists' });
  assert.deepEqual(await store.list(), ['Checkout flows']);
});

test('a folder that exists only on a recording counts as existing', async () => {
  const store = createFolderStore(memoryArea());
  assert.deepEqual(await store.add('Bugs', [{ folder: 'bugs' }]), { ok: false, error: 'exists' });
  assert.deepEqual(await store.add('  ', []), { ok: false, error: 'empty' });
  assert.deepEqual(await store.list(), []);
});
