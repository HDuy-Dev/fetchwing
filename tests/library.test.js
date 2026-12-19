import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNSORTED, cleanFolderName, filterRecordings, folderCounts, folderKey, folderList, nextAfterDelete, relativeDate, sourceLabel, thumbStyle } from '../src/lib/library.js';

const metas = [
  { id: '1', name: 'Checkout (bug)', origin: 'https://shop.example.com', folder: 'A' },
  { id: '2', name: 'Login', origin: 'https://www.acme.test' },
  { id: '3', name: 'Cart', origin: 'https://shop.example.com', folder: 'b' },
];

test('folder names are trimmed, collapsed and checked case-insensitively', () => {
  assert.equal(folderKey('  Bugs '), 'bugs');
  assert.deepEqual(cleanFolderName('  Bugs  ', ['bugs']), { ok: false, error: 'exists' });
  assert.deepEqual(cleanFolderName('   ', []), { ok: false, error: 'empty' });
  assert.deepEqual(cleanFolderName(' My   bugs ', []), { ok: true, name: 'My bugs' });
});

test('folderList keeps stored order then adds folders found only on metas', () => {
  assert.deepEqual(folderList(['B'], [{ folder: 'a' }, { folder: 'b' }]), ['B', 'a']);
});

test('folderCounts counts all, unsorted and per folder', () => {
  assert.deepEqual(folderCounts(metas, ['A', 'b', 'C']), { all: 3, unsorted: 1, byFolder: { A: 1, b: 1, C: 0 } });
});

test('filterRecordings: folder views and global literal search', () => {
  assert.deepEqual(filterRecordings(metas, { folder: UNSORTED }).map((m) => m.id), ['2']);
  assert.deepEqual(filterRecordings(metas, { folder: 'A' }).map((m) => m.id), ['1']);
  assert.equal(filterRecordings(metas, { query: '   ' }).length, 3);
  assert.deepEqual(filterRecordings(metas, { folder: 'A', query: '(' }).map((m) => m.id), ['1']);
  assert.deepEqual(filterRecordings(metas, { folder: 'A', query: 'ACME' }).map((m) => m.id), ['2']);
  assert.deepEqual(filterRecordings(metas, { query: 'b' }).map((m) => m.id), ['1', '3']);
});

test('thumbStyle is stable and uses the host initial', () => {
  const t = thumbStyle('https://shop.example.com');
  assert.deepEqual(t, thumbStyle('https://shop.example.com'));
  assert.equal(t.initial, 'S');
  assert.equal(thumbStyle('https://www.acme.test').initial, 'A');
  assert.equal(thumbStyle('nope').initial, '?');
  assert.ok(Number.isInteger(t.hue) && t.hue >= 0 && t.hue < 360);
});

test('nextAfterDelete: the following recording, else the previous, else null', () => {
  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(nextAfterDelete(list, 'b'), 'c');
  assert.equal(nextAfterDelete(list, 'c'), 'b');
  assert.equal(nextAfterDelete([{ id: 'a' }], 'a'), null);
  assert.equal(nextAfterDelete(list, 'zz'), null);
});

test('relativeDate: minutes, hours, yesterday, days, then a short date', () => {
  const now = new Date(2026, 11, 19, 15, 0).getTime();
  assert.equal(relativeDate(now - 20e3, now), 'Just now');
  assert.equal(relativeDate(now - 5 * 60e3, now), '5m ago');
  assert.equal(relativeDate(now - 3 * 3600e3, now), '3h ago');
  assert.equal(relativeDate(new Date(2026, 11, 18, 23, 0).getTime(), now), 'Yesterday');
  assert.equal(relativeDate(new Date(2026, 11, 15, 9, 0).getTime(), now), '4 days ago');
  assert.equal(relativeDate(new Date(2026, 11, 6, 9, 0).getTime(), now), '6 Dec');
  assert.equal(relativeDate(new Date(2025, 10, 20, 9, 0).getTime(), now), '20 Nov 2025');
});

test('sourceLabel says Desktop for video recordings, Tab otherwise', () => {
  assert.equal(sourceLabel({ kind: 'video' }), 'Desktop');
  assert.equal(sourceLabel({ kind: 'tab' }), 'Tab');
  assert.equal(sourceLabel({}), 'Tab');
});
