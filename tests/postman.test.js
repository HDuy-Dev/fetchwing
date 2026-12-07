import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyWorkspace, applyMutation, children } from '../src/lib/model.js';
import { exportCollection, exportRequest, exportEnvironment, exportFileName } from '../src/lib/postman.js';

const apply = (ws, m) => {
  const r = applyMutation(ws, m, 100);
  assert.ok(r.workspace, `mutation failed: ${r.error}`);
  return r.workspace;
};

// Collection "API" → folder "Users" → POST "Create" (json, auth header, script, mock, docs), plus a urlencoded request and a deleted one.
function sample() {
  let ws = emptyWorkspace();
  const c = children(ws, null)[0].id;
  ws = apply(ws, { type: 'renameItem', id: c, name: 'API' });
  ws = apply(ws, { type: 'addItem', id: 'f', itemType: 'folder', parentId: c, name: 'Users' });
  ws = apply(ws, {
    type: 'addItem', id: 'r1', itemType: 'request', parentId: 'f', name: 'Create',
    fields: {
      method: 'POST', url: 'https://x.dev/users',
      headers: [{ key: 'Authorization', value: 'Bearer abc', enabled: true }, { key: 'X-Trace', value: '1', enabled: false }],
      body: { mode: 'json', raw: '{"a":1}', fields: [] },
      script: 'fw.log(1)\nfw.log(2)',
      docs: { type: 'doc', content: [] },
    },
  });
  ws = apply(ws, { type: 'updateMock', id: 'r1', patch: { status: 201, body: 'ok' } });
  ws = apply(ws, {
    type: 'addItem', id: 'r2', itemType: 'request', parentId: c, name: 'Login',
    fields: { method: 'POST', url: 'https://x.dev/login', body: { mode: 'urlencoded', raw: '', fields: [{ key: 'u', value: 'a', enabled: true }, { key: 'p', value: 'b', enabled: false }] } },
  });
  ws = apply(ws, { type: 'addItem', id: 'gone', itemType: 'request', parentId: c, name: 'Gone' });
  ws = apply(ws, { type: 'deleteItem', id: 'gone' });
  return { ws, c };
}

test('exportCollection maps folders, requests, headers, bodies and scripts', () => {
  const { ws, c } = sample();
  const out = exportCollection(ws, c);
  assert.equal(out.info.name, 'API');
  assert.equal(out.info.schema, 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json');
  assert.deepEqual(out.item.map(i => i.name), ['Users', 'Login']);
  const create = out.item[0].item[0];
  assert.equal(create.request.method, 'POST');
  assert.deepEqual(create.request.url, { raw: 'https://x.dev/users' });
  assert.deepEqual(create.request.header, [
    { key: 'Authorization', value: '', disabled: false },
    { key: 'X-Trace', value: '1', disabled: true },
  ]);
  assert.deepEqual(create.request.body, { mode: 'raw', raw: '{"a":1}', options: { raw: { language: 'json' } } });
  assert.equal(create.event[0].listen, 'test');
  assert.deepEqual(create.event[0].script.exec, ['fw.log(1)', 'fw.log(2)']);
  assert.equal(create._fetchwing.mock.status, 201);
  assert.deepEqual(create._fetchwing.docs, { type: 'doc', content: [] });
  const login = out.item[1];
  assert.equal(login.request.body.mode, 'urlencoded');
  assert.deepEqual(login.request.body.urlencoded, [{ key: 'u', value: 'a', disabled: false }, { key: 'p', value: 'b', disabled: true }]);
  assert.equal(login.event, undefined);
  assert.ok(!JSON.stringify(out).includes('Gone'));
});

test('exportRequest is a one-item collection marked as a request', () => {
  const { ws } = sample();
  const out = exportRequest(ws, 'r1');
  assert.equal(out._fetchwing.kind, 'request');
  assert.equal(out.info.name, 'Create');
  assert.equal(out.item.length, 1);
  assert.equal(out.item[0].name, 'Create');
});

test('exportEnvironment blanks secrets only', () => {
  const out = exportEnvironment({ name: 'Stg', vars: [{ key: 'host', value: 'h', secret: false }, { key: 'tok', value: 's3', secret: true }] });
  assert.equal(out.name, 'Stg');
  assert.equal(out._postman_variable_scope, 'environment');
  assert.deepEqual(out.values, [
    { key: 'host', value: 'h', type: 'default', enabled: true },
    { key: 'tok', value: '', type: 'secret', enabled: true },
  ]);
});

test('exportFileName sanitizes and shortens', () => {
  assert.equal(exportFileName('a/b:c', 'collection'), 'a-b-c.postman_collection.json');
  assert.equal(exportFileName('  ', 'environment'), 'export.postman_environment.json');
  assert.equal(exportFileName('x'.repeat(200), 'collection'), `${'x'.repeat(80)}.postman_collection.json`);
});
