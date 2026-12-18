import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyWorkspace, applyMutation, children } from '../src/lib/model.js';
import { deriveActiveMocks } from '../src/lib/mocks.js';
import { popupView, siteStep, filterRows, matchRanges, displayUrl, recordBar } from '../src/lib/popup-model.js';

function workspace() {
  let ws = emptyWorkspace();
  const c = children(ws, null)[0].id;
  const run = m => { ws = applyMutation(ws, m, 1).workspace; };
  run({ type: 'updateEnvironment', id: ws.activeEnvId, patch: { vars: [{ key: 'base', value: 'http://localhost:3000' }] } });
  run({ type: 'addItem', id: 'a', itemType: 'request', parentId: c, name: 'Users', fields: { url: '{{base}}/api/users' } });
  run({ type: 'addItem', id: 'c', itemType: 'request', parentId: c, name: 'Missing var', fields: { url: '{{nope}}/x' } });
  run({ type: 'addItem', id: 'd', itemType: 'request', parentId: c, name: 'No mock', fields: { url: 'http://x.test' } });
  run({ type: 'updateMock', id: 'a', patch: { status: 500, body: '{}' } });
  run({ type: 'setMockEnabled', id: 'c', enabled: true });
  return { get ws() { return ws; }, run };
}

const view = (w, ctx = {}) => popupView(w.ws, { mockSites: [], tabOrigin: null, hasAccess: false, ...ctx });
const row = (v, id) => v.rows.find(r => r.id === id);

test('lists every request in tree order, whether its mock is on or off', () => {
  const w = workspace();
  const collection = children(w.ws, null)[0].id;
  w.run({ type: 'addItem', id: 'f', itemType: 'folder', parentId: collection, name: 'Folder' });
  w.run({ type: 'addItem', id: 'e', itemType: 'request', parentId: 'f', name: 'In folder', fields: { url: 'http://x.test/e' } });
  w.run({ type: 'moveItem', id: 'f', parentId: collection, order: 0 });
  assert.deepEqual(view(w).rows.map(r => r.id), ['e', 'a', 'c', 'd']);
  w.run({ type: 'setMockEnabled', id: 'a', enabled: true });
  w.run({ type: 'disableAllMocks' });
  assert.deepEqual(view(w).rows.map(r => r.id), ['e', 'a', 'c', 'd']);
  w.run({ type: 'deleteItem', id: 'f' });
  assert.deepEqual(view(w).rows.map(r => r.id), ['a', 'c', 'd']);
});

test('url is resolved without scheme; unresolved keeps raw url and lists missing', () => {
  const v = view(workspace());
  assert.deepEqual(row(v, 'a'), { id: 'a', method: 'GET', name: 'Users', url: 'localhost:3000/api/users', shortUrl: '/api/users', status: 500, path: 'My Collection', enabled: false, missing: [], problem: null });
  assert.deepEqual(row(v, 'c').missing, ['nope']);
  assert.equal(row(v, 'c').url, '{{nope}}/x');
});

test('counts match the badge', () => {
  const w = workspace();
  w.run({ type: 'setMockEnabled', id: 'a', enabled: true });
  const v = view(w);
  assert.equal(v.liveCount, 1);
  assert.equal(v.liveCount, deriveActiveMocks(w.ws).length);
  assert.equal(v.idleCount, 1);
  assert.deepEqual(v.envs, [{ id: w.ws.activeEnvId, name: 'Local' }]);
  assert.equal(v.activeEnvId, w.ws.activeEnvId);
  w.run({ type: 'setActiveEnv', id: null });
  assert.equal(view(w).activeEnvId, null);
});

test('banner and active site', () => {
  const o = 'http://shop.local:5173';
  const w = workspace();
  const flags = ctx => { const v = view(w, ctx); return [v.siteActive, v.showBanner]; };
  assert.deepEqual(flags({ tabOrigin: o }), [false, false]); // nothing live yet
  w.run({ type: 'setMockEnabled', id: 'a', enabled: true });
  assert.deepEqual(flags({ tabOrigin: o }), [false, true]);
  assert.deepEqual(flags({ tabOrigin: o, mockSites: [o], hasAccess: true }), [true, false]);
  assert.deepEqual(flags({ tabOrigin: o, mockSites: [o], hasAccess: false }), [false, true]);
  assert.deepEqual(flags({ tabOrigin: null }), [false, false]);
  assert.deepEqual(flags({ tabOrigin: 'chrome://extensions' }), [false, false]);
});

test('siteStep decides what turning a mock on needs', () => {
  const o = 'http://a.test';
  assert.equal(siteStep({ origin: null, mockSites: [], hasAccess: false }), 'none');
  assert.equal(siteStep({ origin: 'null', mockSites: [], hasAccess: false }), 'none');
  assert.equal(siteStep({ origin: 'chrome://newtab', mockSites: [], hasAccess: false }), 'none');
  assert.equal(siteStep({ origin: o, mockSites: [o], hasAccess: true }), 'none');
  assert.equal(siteStep({ origin: o, mockSites: [], hasAccess: true }), 'add');
  assert.equal(siteStep({ origin: o, mockSites: [o], hasAccess: false }), 'grant');
  assert.equal(siteStep({ origin: o, mockSites: [], hasAccess: false }), 'grant');
});

test('a request whose folder was deleted by sync stays listed, so its running mock can be seen and turned off', () => {
  const w = workspace();
  const collection = children(w.ws, null)[0].id;
  w.run({ type: 'addItem', id: 'f', itemType: 'folder', parentId: collection, name: 'Folder' });
  w.run({ type: 'addItem', id: 'o', itemType: 'request', parentId: 'f', name: 'Orphan', fields: { url: 'http://x.test/o' } });
  w.run({ type: 'setMockEnabled', id: 'o', enabled: true });
  // Sync can keep a newer request while its folder arrives deleted from another device.
  const ws = { ...w.ws, items: { ...w.ws.items, f: { ...w.ws.items.f, deleted: true } } };
  const v = popupView(ws, { mockSites: [], tabOrigin: null, hasAccess: false });
  assert.deepEqual(v.rows.map(r => r.id), ['a', 'c', 'd', 'o']);
  assert.equal(v.liveCount, 1);
  assert.equal(v.idleCount, 1);
});

test('rows carry the collection and folder path', () => {
  const w = workspace();
  const collection = children(w.ws, null)[0].id;
  w.run({ type: 'addItem', id: 'f', itemType: 'folder', parentId: collection, name: 'Folder' });
  w.run({ type: 'addItem', id: 'e', itemType: 'request', parentId: 'f', name: 'In folder', fields: { url: 'http://x.test/e' } });
  assert.equal(row(view(w), 'e').path, 'My Collection / Folder');
  assert.equal(row(view(w), 'a').path, 'My Collection');
});

test('filterRows matches every word against method, name, url and path, ignoring case', () => {
  const rows = [
    { id: '1', method: 'GET', name: 'List users', url: 'api.example.com/users', path: 'Shop API' },
    { id: '2', method: 'POST', name: 'Create order', url: 'api.example.com/orders', path: 'Shop API / Orders' },
    { id: '3', method: 'POST', name: 'Create order', url: 'staging.example.com/orders', path: 'Staging / Orders' },
  ];
  const ids = q => filterRows(rows, q).map(r => r.id);
  assert.deepEqual(ids(''), ['1', '2', '3']);
  assert.deepEqual(ids('   '), ['1', '2', '3']);
  assert.deepEqual(ids('ORDER'), ['2', '3']);
  assert.deepEqual(ids('post staging'), ['3']);
  assert.deepEqual(ids('get'), ['1']);
  assert.deepEqual(ids('shop orders'), ['2']);
  assert.deepEqual(ids('invoice'), []);
  assert.deepEqual(ids('(.*['), []);
});

test('matchRanges finds every match, merged and in order', () => {
  assert.deepEqual(matchRanges('Order orders', 'order'), [[0, 5], [6, 11]]);
  assert.deepEqual(matchRanges('abc', 'b c'), [[1, 3]]);
  assert.deepEqual(matchRanges('aaaa', 'aa'), [[0, 4]]);
  assert.deepEqual(matchRanges('a.*b', '.*'), [[1, 3]]);
  assert.deepEqual(matchRanges('abc', ''), []);
  assert.deepEqual(matchRanges('abc', 'x'), []);
});

test('rows say why a mock cannot run', () => {
  const w = workspace();
  const collection = children(w.ws, null)[0].id;
  w.run({ type: 'addItem', id: 'n', itemType: 'request', parentId: collection, name: 'No url' });
  const v = view(w);
  assert.equal(row(v, 'c').problem, 'Not running · Unresolved variable: nope');
  assert.equal(row(v, 'n').problem, 'Not running · No URL');
  assert.equal(row(v, 'a').problem, null);
});

test('filterRows searches the problem text shown instead of the url', () => {
  const rows = [
    { id: '1', method: 'GET', name: 'A', url: '{{nope}}/x', path: '', problem: 'Not running · Unresolved variable: nope' },
    { id: '2', method: 'GET', name: 'B', url: 'api.test/x', path: '', problem: null },
  ];
  assert.deepEqual(filterRows(rows, 'not running').map(r => r.id), ['1']);
  assert.deepEqual(filterRows(rows, '{{').map(r => r.id), []);
});

test('matchRanges keeps positions when lowercasing changes the length', () => {
  assert.deepEqual(matchRanges('İstanbul', 'stan'), [[1, 5]]);
  assert.deepEqual(matchRanges('Café İ', 'café'), [[0, 4]]);
});

test('a request left in a deleted folder has no folder path', () => {
  const w = workspace();
  const collection = children(w.ws, null)[0].id;
  w.run({ type: 'addItem', id: 'f', itemType: 'folder', parentId: collection, name: 'Gone' });
  w.run({ type: 'addItem', id: 'o', itemType: 'request', parentId: 'f', name: 'Orphan', fields: { url: 'http://x.test/o' } });
  const ws = { ...w.ws, items: { ...w.ws.items, f: { ...w.ws.items.f, deleted: true } } };
  const v = popupView(ws, { mockSites: [], tabOrigin: null, hasAccess: false });
  assert.equal(v.rows.find(r => r.id === 'o').path, '');
  assert.deepEqual(filterRows(v.rows, 'gone'), []);
});


test('Greek final sigma matches either case', () => {
  assert.deepEqual(matchRanges('ΟΔΟΣ', 'οδος'), [[0, 4]]);
  assert.deepEqual(matchRanges('οδος', 'ΟΔΟΣ'), [[0, 4]]);
});

function rowsFor(requests) {
  let ws = emptyWorkspace();
  const parentId = children(ws, null)[0].id;
  requests.forEach(([url, method = 'GET'], i) => {
    ws = applyMutation(ws, { type: 'addItem', id: `r${i}`, itemType: 'request', parentId, name: `R${i}`, fields: { url, method } }, 1).workspace;
  });
  return popupView(ws, { mockSites: [], tabOrigin: null, hasAccess: false }).rows;
}
const shortUrls = requests => rowsFor(requests).map(r => r.shortUrl);

test('short url drops the host and keeps path, query and fragment', () => {
  assert.deepEqual(
    shortUrls([['https://api.x.test/a/b?page=1#top'], ['https://api.x.test'], ['https://api.x.test/'], ['api.x.test?q=1'], ['[::1]:3000/v6'], ['/relative/path']]),
    ['/a/b?page=1#top', '/', '/', '/?q=1', '/v6', '/relative/path'],
  );
});

test('short url keeps the host when another host has the same method and path', () => {
  assert.deepEqual(
    shortUrls([['https://api.x.test/orders', 'POST'], ['https://staging.x.test/orders', 'POST'], ['https://other.x.test/orders', 'GET']]),
    ['api.x.test/orders', 'staging.x.test/orders', '/orders'],
  );
  assert.deepEqual(shortUrls([['http://localhost:3000/a'], ['http://localhost:4000/a']]), ['localhost:3000/a', 'localhost:4000/a']);
});

test('the same host in another case is not a different host', () => {
  assert.deepEqual(shortUrls([['https://API.x.test/a'], ['https://api.x.test/a']]), ['/a', '/a']);
});

test('search shows the full url only when the match needs the host', () => {
  const [row] = rowsFor([['https://api.shop.test/api/orders']]);
  assert.equal(displayUrl(row, ''), '/api/orders');
  assert.equal(displayUrl(row, 'orders'), '/api/orders');
  assert.equal(displayUrl(row, 'api'), '/api/orders');
  assert.equal(displayUrl(row, 'R0'), '/api/orders');
  assert.equal(displayUrl(row, 'SHOP'), 'api.shop.test/api/orders');
  assert.equal(displayUrl(row, 'orders shop'), 'api.shop.test/api/orders');
  assert.equal(displayUrl(row, 'test/api'), 'api.shop.test/api/orders');
});

test('filtering still searches the hidden host', () => {
  const rows = rowsFor([['https://api.shop.test/orders']]);
  assert.equal(filterRows(rows, 'shop').length, 1);
});

test('a request that cannot run does not force others to show their host', () => {
  assert.equal(rowsFor([['https://api.x.test/a'], ['{{nope}}/a']])[0].shortUrl, '/a');
});

test('overrides are counted and need the site too', () => {
  const w = workspace();
  const ctx = { tabOrigin: 'http://localhost:3000' };
  assert.deepEqual([view(w, ctx).overrideCount, view(w, ctx).showBanner], [0, false]);
  const overrides = {
    'GET a': { method: 'GET', url: 'https://api.shop.test/v1/me?x=1', updatedAt: 1, changes: [{ path: ['plan'], value: '"pro"' }] },
    'POST b': { method: 'POST', url: 'https://api.shop.test/v1/pay', updatedAt: 2, changes: [{ path: ['items', 0, 'price'], value: '1' }, { path: ['total'], value: '2' }] },
  };
  const v = view(w, { ...ctx, overrides });
  assert.deepEqual([v.overrideCount, v.showBanner, v.liveCount], [2, true, 0]);
  // Newest first, so a restored override returns to its place.
  assert.deepEqual(v.overrideRows.map(r => [r.id, r.shortUrl, r.detail]), [
    ['POST b', '/v1/pay', '2 values: items[0].price, total'],
    ['GET a', '/v1/me?x=1', '1 value: plan'],
  ]);
  assert.deepEqual(filterRows(v.overrideRows, 'price').map(r => r.id), ['POST b']);
  assert.deepEqual(filterRows(v.overrideRows, 'undefined'), []);
});

test('live mocks that answer the same request are named', () => {
  const w = workspace();
  const collection = children(w.ws, null)[0].id;
  w.run({ type: 'addItem', id: 't', itemType: 'request', parentId: collection, name: 'Users copy', fields: { url: 'http://localhost:3000/api/users' } });
  w.run({ type: 'setMockEnabled', id: 'a', enabled: true });
  assert.deepEqual(view(w).duplicates, []);
  // Changing environment can bring two enabled mocks onto one URL; nothing stops that.
  w.run({ type: 'setMockEnabled', id: 't', enabled: true });
  assert.deepEqual(view(w).duplicates, ['Users', 'Users copy']);
});

test('recordBar: idle on https, unsupported on chrome://', () => {
  assert.equal(recordBar(null, { id: 1, url: 'https://app.test/x' }, 0, true).mode, 'idle');
  assert.equal(recordBar(null, { id: 1, url: 'chrome://extensions' }, 0, false).mode, 'unsupported');
});

test('recordBar: recording shows elapsed time and offers new origins', () => {
  const session = { tabId: 1, origins: ['https://app.test'], startedAt: 1000, stopReason: null, live: true };
  const same = recordBar(session, { id: 1, url: 'https://app.test/a' }, 66000, true);
  assert.equal(same.mode, 'recording');
  assert.equal(same.elapsed, '1:05');
  assert.equal(same.allowSite, false);
  assert.equal(recordBar(session, { id: 1, url: 'https://login.other.test/' }, 66000, false).allowSite, true);
});

test('recordBar: other-tab when the recording is on a different tab', () => {
  const session = { tabId: 2, origins: ['https://app.test'], startedAt: 0, stopReason: null };
  assert.equal(recordBar(session, { id: 1, url: 'https://app.test/' }, 0, true).mode, 'other-tab');
});

test('recordBar: the Web Store is unsupported', () => {
  for (const url of ['https://chromewebstore.google.com/detail/x', 'https://chrome.google.com/webstore/detail/x']) {
    assert.equal(recordBar(null, { id: 1, url }, 0, true).mode, 'unsupported');
  }
});

test('recordBar: a size stop shows when idle, not once a new recording runs', () => {
  const tab = { id: 1, url: 'https://app.test/x' };
  const ended = { id: 'r1', tabId: 1, origins: ['https://app.test'], stopReason: 'size', at: 5 };
  const idle = recordBar(null, tab, 10, true, ended);
  assert.equal(idle.mode, 'idle');
  assert.equal(idle.stopReason, 'size');
  assert.equal(recordBar(null, tab, 10, true, { ...ended, stopReason: null }).stopReason, null);
  const session = { id: 'r2', tabId: 1, origins: ['https://app.test'], startedAt: 8, stopReason: null };
  assert.equal(recordBar(session, tab, 10, true, ended).stopReason, null);
  assert.equal(recordBar(null, tab, 10, true).stopReason, null);
});

test('recordBar: starting until the reloaded page answers, then recording', () => {
  const tab = { id: 1, url: 'https://app.test/x' };
  const session = { id: 'r1', tabId: 1, origins: ['https://app.test'], startedAt: 0, stopReason: null, live: false };
  assert.equal(recordBar(session, tab, 500, true).mode, 'starting');
  assert.equal(recordBar({ ...session, live: true }, tab, 500, true).mode, 'recording');
});

test('recordBar: a recording that just ended offers to open it, for 10 minutes', () => {
  const tab = { id: 1, url: 'https://app.test/x' };
  const ended = { id: 'r1', tabId: 1, origins: ['https://app.test'], stopReason: null, at: 1000 };
  assert.equal(recordBar(null, tab, 1000 + 60_000, true, ended).saved.id, 'r1');
  assert.equal(recordBar(null, tab, 1000 + 10 * 60_000, true, ended).saved, null);
  const session = { id: 'r2', tabId: 1, origins: ['https://app.test'], startedAt: 2000, stopReason: null, live: true };
  assert.equal(recordBar(session, tab, 3000, true, ended).saved, null);
});
