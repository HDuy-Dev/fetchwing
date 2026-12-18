import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBackup, parseBackup } from '../src/lib/backup.js';
import { applyMutation, emptyWorkspace, newRequest } from '../src/lib/model.js';
import { parseImport } from '../src/lib/postman.js';
import { resolveMode } from '../src/lib/theme.js';

function sample() {
  const ws = emptyWorkspace();
  const collection = Object.values(ws.items)[0];
  collection.updatedAt = 5;
  ws.items.r1 = { id: 'r1', type: 'request', parentId: collection.id, order: 0, name: 'Get', updatedAt: 5, deleted: false, ...newRequest({ url: 'https://a.test', mock: { enabled: true, status: 201, headers: [], body: 'x', delayMs: 0 } }) };
  ws.items.gone = { id: 'gone', type: 'folder', parentId: collection.id, order: 1, name: 'Old', updatedAt: 5, deleted: true };
  return ws;
}

test('a backup file restores what a fresh device is missing, with mocks off', () => {
  const result = parseImport(JSON.stringify(makeBackup(sample())));
  assert.equal(result.kind, 'backup');
  const { workspace } = applyMutation(emptyWorkspace(), { type: 'restoreBackup', data: result.data }, 9);
  assert.equal(Object.keys(workspace.items).length, 2); // the untouched default collection is not duplicated
  assert.equal(workspace.items.r1.mock.enabled, false);
  assert.equal(workspace.items.r1.mock.status, 201);
  assert.ok(workspace.environments[workspace.activeEnvId]);
});

test('restoring keeps local edits and revives deleted entries', () => {
  const ws = sample();
  const data = makeBackup(ws);
  ws.items.r1 = { ...ws.items.r1, name: 'Renamed' };
  const id = Object.keys(ws.environments)[0];
  ws.environments[id] = { ...ws.environments[id], deleted: true, updatedAt: 6 };
  const { workspace } = applyMutation(ws, { type: 'restoreBackup', data }, 9);
  assert.equal(workspace.items.r1.name, 'Renamed');
  assert.equal(workspace.environments[id].deleted, false);
  assert.equal(workspace.environments[id].updatedAt, 9);
});

test('a damaged backup is refused', () => {
  const data = makeBackup(sample());
  data.items.r1.headers = 'no';
  assert.equal(parseBackup(data), null);
  assert.ok(parseImport(JSON.stringify(data)).error);
});

test('theme preference resolves to a mode', () => {
  assert.equal(resolveMode('light'), 'light');
  assert.equal(resolveMode('nonsense'), 'dark');
  assert.equal(resolveMode('auto'), 'dark');
});
