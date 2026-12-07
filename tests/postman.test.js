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

// ---------- import ----------
import { parseImport, attachTo, describeImport, MAX_IMPORT_BYTES } from '../src/lib/postman.js';

const col = (item, extra = {}) => JSON.stringify({ info: { name: 'C', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, item, ...extra });
const req = (name, request, extra = {}) => ({ name, request, ...extra });
const byName = (res, name) => res.items.find(i => i.name === name);

test('MAX_IMPORT_BYTES is 10 MB', () => assert.equal(MAX_IMPORT_BYTES, 10 * 1024 * 1024));

test('imports a collection with folders, ids and parents', () => {
  const res = parseImport(col([{ name: 'F', item: [req('A', { method: 'GET', url: 'https://x.dev/a' })] }, req('B', 'https://x.dev/b')]));
  assert.equal(res.kind, 'collection');
  assert.equal(res.name, 'C');
  const root = res.items[0];
  assert.deepEqual([root.type, root.parentId, root.name], ['collection', null, 'C']);
  const f = byName(res, 'F');
  assert.equal(f.parentId, root.id);
  assert.equal(byName(res, 'A').parentId, f.id);
  assert.equal(byName(res, 'B').url, 'https://x.dev/b');
  assert.equal(new Set(res.items.map(i => i.id)).size, res.items.length);
  assert.equal(describeImport(res), 'Collection · 2 requests');
});

test('accepts a v2.0 schema and an empty collection', () => {
  const res = parseImport(JSON.stringify({ info: { name: 'Old', schema: 'https://schema.getpostman.com/json/collection/v2.0.0/collection.json' }, item: [] }));
  assert.equal(res.kind, 'collection');
  assert.equal(res.items.length, 1);
  assert.equal(describeImport(res), 'Collection · 0 requests');
});

test('url as object, headers, disabled flags and missing header', () => {
  const res = parseImport(col([
    req('O', { method: 'POST', url: { protocol: 'https', host: ['api', 'x', 'dev'], path: ['v1', ':id'], query: [{ key: 'q', value: '1' }, { key: 'off', value: '2', disabled: true }] }, header: [{ key: 'A', value: '1' }, { key: 'B', value: '2', disabled: true }] }),
    req('N', { method: 'GET', url: { raw: 'https://x.dev/raw' } }),
  ]));
  assert.equal(byName(res, 'O').url, 'https://api.x.dev/v1/:id?q=1');
  assert.deepEqual(byName(res, 'O').headers, [{ key: 'A', value: '1', enabled: true }, { key: 'B', value: '2', enabled: false }]);
  assert.equal(byName(res, 'N').url, 'https://x.dev/raw');
  assert.deepEqual(byName(res, 'N').headers, []);
});

test('body modes: raw json/text, undeclared json, graphql, urlencoded, formdata, file', () => {
  const res = parseImport(col([
    req('J', { url: 'u', body: { mode: 'raw', raw: '{"a":1}', options: { raw: { language: 'json' } } } }),
    req('T', { url: 'u', body: { mode: 'raw', raw: 'hello', options: { raw: { language: 'text' } } } }),
    req('U', { url: 'u', body: { mode: 'raw', raw: '[1]' } }),
    req('S', { url: 'u', body: { mode: 'raw', raw: 'plain' } }),
    req('G', { url: 'u', body: { mode: 'graphql', graphql: { query: '{a}', variables: '{"x":1}' } } }),
    req('E', { url: 'u', body: { mode: 'urlencoded', urlencoded: [{ key: 'k', value: 'v' }, { key: 'd', value: 'x', disabled: true }] } }),
    req('F', { url: 'u', body: { mode: 'formdata', formdata: [{ key: 't', value: 'v', type: 'text' }, { key: 'f', type: 'file', src: 'a.png' }] } }),
    req('X', { url: 'u', body: { mode: 'file', file: { src: 'a' } } }),
  ]));
  assert.deepEqual(byName(res, 'J').body, { mode: 'json', raw: '{"a":1}', fields: [] });
  assert.equal(byName(res, 'T').body.mode, 'text');
  assert.equal(byName(res, 'U').body.mode, 'json');
  assert.equal(byName(res, 'S').body.mode, 'text');
  assert.deepEqual(JSON.parse(byName(res, 'G').body.raw), { query: '{a}', variables: { x: 1 } });
  assert.equal(byName(res, 'G').body.mode, 'json');
  assert.deepEqual(byName(res, 'E').body.fields, [{ key: 'k', value: 'v', enabled: true }, { key: 'd', value: 'x', enabled: false }]);
  assert.deepEqual(byName(res, 'F').body.fields, [{ key: 't', value: 'v', enabled: true }]);
  assert.equal(byName(res, 'X').body.mode, 'none');
  assert.ok(res.warnings.some(w => /file/i.test(w)));
});

test('test scripts import, pre-request scripts are dropped and counted', () => {
  const res = parseImport(col([req('S', { url: 'u' }, { event: [
    { listen: 'test', script: { exec: ['a()', 'b()'] } },
    { listen: 'prerequest', script: { exec: ['p()'] } },
  ] })]));
  assert.equal(byName(res, 'S').script, 'a()\nb()');
  assert.ok(res.warnings.some(w => /pre-request/i.test(w)));
});

test('auth: bearer, basic, apikey header, inheritance, noauth, unsupported', () => {
  const bearer = { type: 'bearer', bearer: [{ key: 'token', value: 'T' }] };
  const res = parseImport(col([
    { name: 'F', auth: bearer, item: [
      req('In', { url: 'u' }),
      req('No', { url: 'u', auth: { type: 'noauth' } }, {}),
      req('Basic', { url: 'u', auth: { type: 'basic', basic: [{ key: 'username', value: 'a' }, { key: 'password', value: 'b' }] } }),
      req('Key', { url: 'u', auth: { type: 'apikey', apikey: [{ key: 'key', value: 'X-K' }, { key: 'value', value: 'v' }, { key: 'in', value: 'header' }] } }),
      req('Oauth', { url: 'u', auth: { type: 'oauth2' } }),
    ] },
  ]));
  assert.deepEqual(byName(res, 'In').headers, [{ key: 'Authorization', value: 'Bearer T', enabled: true }]);
  assert.deepEqual(byName(res, 'No').headers, []);
  assert.equal(byName(res, 'Basic').headers[0].value, `Basic ${Buffer.from('a:b').toString('base64')}`);
  assert.deepEqual(byName(res, 'Key').headers, [{ key: 'X-K', value: 'v', enabled: true }]);
  assert.ok(res.warnings.some(w => /auth/i.test(w)));
});

test('collection variables, saved responses and collection scripts', () => {
  const res = parseImport(col([req('A', { url: 'u' }, { response: [{ name: 'ex' }] })], { variable: [{ key: 'host', value: 'h' }], event: [{ listen: 'test', script: { exec: ['x'] } }] }));
  assert.deepEqual(res.variables, [{ key: 'host', value: 'h', secret: false }]);
  assert.equal(res.items.length, 2);
});

test('_fetchwing: mock is forced off, docs kept, single-request files become kind "requests"', () => {
  const file = JSON.stringify({
    info: { name: 'R', schema: 'x' }, _fetchwing: { kind: 'request' },
    item: [req('R', { method: 'GET', url: 'u' }, { _fetchwing: { mock: { enabled: true, status: 404, headers: [], body: 'b', delayMs: 5 }, docs: { type: 'doc' } } })],
  });
  const res = parseImport(file);
  assert.equal(res.kind, 'requests');
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].parentId, null);
  assert.equal(res.items[0].mock.enabled, false);
  assert.equal(res.items[0].mock.status, 404);
  assert.deepEqual(res.items[0].docs, { type: 'doc' });
  assert.equal(describeImport(res), '1 request');
});

test('environment import: secrets, disabled values, empty keys', () => {
  const res = parseImport(JSON.stringify({ name: 'Stg', values: [
    { key: 'a', value: '1', enabled: true }, { key: 'tok', value: '', type: 'secret' },
    { key: 'off', value: 'x', enabled: false }, { key: '', value: 'y' },
  ] }));
  assert.equal(res.kind, 'environment');
  assert.equal(res.name, 'Stg');
  assert.deepEqual(res.vars, [{ key: 'a', value: '1', secret: false }, { key: 'tok', value: '', secret: true }]);
  assert.ok(res.warnings.some(w => /disabled/i.test(w)));
  assert.equal(describeImport(res), 'Environment · 2 variables');
});

test('cURL text becomes requests; a bad command is skipped with a warning', () => {
  const res = parseImport(`curl 'https://x.dev/a?x=1' -H 'Authorization: Bearer t' -b 'sid=1'\ncurl\n`);
  assert.equal(res.kind, 'requests');
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].name, '/a');
  assert.equal(res.items[0].parentId, null);
  assert.deepEqual(res.items[0].headers.map(h => h.key), ['Authorization', 'Cookie']);
  assert.ok(res.warnings.length);
});

test('errors: not JSON, unknown JSON, item not an array, too deep, too many items', () => {
  assert.match(parseImport('hello').error, /cURL|JSON/i);
  assert.match(parseImport('{"hello":"world"}').error, /Not a cURL command or a Postman/);
  assert.ok(parseImport(JSON.stringify({ info: { name: 'x' }, item: 'nope' })).error);
  let deep = req('leaf', { url: 'u' });
  for (let i = 0; i < 33; i++) deep = { name: `f${i}`, item: [deep] };
  assert.ok(parseImport(col([deep])).error);
  const many = Array.from({ length: 5001 }, (_, i) => req(`r${i}`, { url: 'u' }));
  assert.ok(parseImport(col(many)).error);
});

test('a __proto__ key in the file does not pollute or leak into items', () => {
  const res = parseImport('{"__proto__":{"polluted":1},"info":{"name":"x"},"item":[{"name":"a","request":{"url":"u","__proto__":{"polluted":2}}}]}');
  assert.equal(res.kind, 'collection');
  assert.equal({}.polluted, undefined);
  assert.equal(byName(res, 'a').polluted, undefined);
});

test('attachTo re-parents only top-level items', () => {
  const items = [{ id: 'a', parentId: null }, { id: 'b', parentId: 'a' }];
  assert.deepEqual(attachTo(items, 'T'), [{ id: 'a', parentId: 'T' }, { id: 'b', parentId: 'a' }]);
});

test('round trip: export → import keeps content, mock off, secret header blank', () => {
  const { ws, c } = sample();
  const res = parseImport(JSON.stringify(exportCollection(ws, c)));
  assert.equal(res.kind, 'collection');
  const create = byName(res, 'Create');
  assert.deepEqual([create.method, create.url, create.script], ['POST', 'https://x.dev/users', 'fw.log(1)\nfw.log(2)']);
  assert.deepEqual(create.body, { mode: 'json', raw: '{"a":1}', fields: [] });
  assert.deepEqual(create.headers, [{ key: 'Authorization', value: '', enabled: true }, { key: 'X-Trace', value: '1', enabled: false }]);
  assert.equal(create.mock.status, 201);
  assert.equal(create.mock.enabled, false);
  assert.deepEqual(create.docs, { type: 'doc', content: [] });
  assert.equal(create.parentId, byName(res, 'Users').id);
  assert.deepEqual(byName(res, 'Login').body.fields, [{ key: 'u', value: 'a', enabled: true }, { key: 'p', value: 'b', enabled: false }]);
  assert.equal(res.items.some(i => i.name === 'Gone'), false);
});

// ---------- review fixes ----------

test('malformed _fetchwing mock and docs are coerced, not stored as-is', () => {
  const file = JSON.stringify({ info: { name: 'x' }, item: [req('R', { url: 'u' }, { _fetchwing: {
    mock: { enabled: true, status: {}, headers: 'x', body: 5, delayMs: 1e12 }, docs: 'nope',
  } })] });
  const r = parseImport(file).items.find(i => i.name === 'R');
  assert.deepEqual(r.mock, { enabled: false, status: 200, headers: [], body: '5', delayMs: 60000 });
  assert.equal('docs' in r, false);
});

test('mock headers keep key/value strings', () => {
  const file = JSON.stringify({ info: { name: 'x' }, item: [req('R', { url: 'u' }, { _fetchwing: { mock: { status: 418, headers: [{ key: 'A', value: 1 }, 7] } } })] });
  const r = parseImport(file).items.find(i => i.name === 'R');
  assert.equal(r.mock.status, 418);
  assert.deepEqual(r.mock.headers, [{ key: 'A', value: '1' }]);
});

test('export blanks token-like headers and sensitive mock headers too', () => {
  let ws = emptyWorkspace();
  const c = children(ws, null)[0].id;
  ws = apply(ws, { type: 'addItem', id: 'r', itemType: 'request', parentId: c, name: 'R', fields: { headers: [
    { key: 'Proxy-Authorization', value: 'p', enabled: true }, { key: 'X-Auth-Token', value: 't', enabled: true },
    { key: 'X-CSRF-Token', value: 'c', enabled: true }, { key: 'Accept', value: 'json', enabled: true },
  ] } });
  ws = apply(ws, { type: 'updateMock', id: 'r', patch: { headers: [{ key: 'Set-Cookie', value: 's=1' }, { key: 'Content-Type', value: 'json' }] } });
  const item = exportCollection(ws, c).item[0];
  assert.deepEqual(item.request.header.map(h => h.value), ['', '', '', 'json']);
  assert.deepEqual(item._fetchwing.mock.headers, [{ key: 'Set-Cookie', value: '' }, { key: 'Content-Type', value: 'json' }]);
});

test('a huge basic-auth password does not throw', () => {
  const file = col([req('B', { url: 'u', auth: { type: 'basic', basic: [{ key: 'username', value: 'a' }, { key: 'password', value: 'p'.repeat(300000) }] } })]);
  const res = parseImport(file);
  assert.equal(res.kind, 'collection');
  assert.ok(byName(res, 'B').headers[0].value.startsWith('Basic '));
});

test('a folder with auth "inherit" passes the collection auth down', () => {
  const bearer = { type: 'bearer', bearer: [{ key: 'token', value: 'T' }] };
  const res = parseImport(col([{ name: 'F', auth: { type: 'inherit' }, item: [req('A', { url: 'u' })] }], { auth: bearer }));
  assert.deepEqual(byName(res, 'A').headers, [{ key: 'Authorization', value: 'Bearer T', enabled: true }]);
  assert.deepEqual(res.warnings, []);
});
