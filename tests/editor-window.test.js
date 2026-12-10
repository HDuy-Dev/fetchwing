import test from 'node:test';
import assert from 'node:assert/strict';
import { editorUrl, editorParams, openEditorTab, unknownSiteNotice } from '../src/lib/editor-window.js';

const BASE = 'chrome-extension://abc/';

function fakeChrome({ contexts = [], failUpdate = false, failTabUpdate = false } = {}) {
  const calls = [];
  return {
    calls,
    runtime: {
      getURL: path => BASE + path,
      getContexts: async filter => { calls.push(['getContexts', filter]); return contexts; },
    },
    tabs: {
      create: async options => { calls.push(['tabs.create', options]); },
      update: async (id, options) => {
        calls.push(['tabs.update', id, options]);
        if (failTabUpdate) throw new Error('No tab with id');
      },
    },
    windows: {
      create: async options => { calls.push(['windows.create', options]); },
      update: async (id, options) => {
        calls.push(['windows.update', id, options]);
        if (failUpdate) throw new Error('No window with id');
      },
    },
    storage: { session: { set: async value => { calls.push(['set', value]); } } },
  };
}
const named = (chrome, name) => chrome.calls.filter(c => c[0] === name);

test('editor url carries the request and the web tab', () => {
  assert.equal(editorUrl('a b&c', 7), 'src/panel/panel.html?window=1&request=a+b%26c&tabId=7');
  assert.equal(editorUrl('a', null), 'src/panel/panel.html?window=1&request=a');
});

test('editor params are read back from the url', () => {
  assert.deepEqual(editorParams('?window=1&request=a+b%26c&tabId=7'), { isEditor: true, requestId: 'a b&c', flowId: null, section: null, tabId: 7 });
  assert.deepEqual(editorParams(''), { isEditor: false, requestId: null, flowId: null, section: null, tabId: null });
  assert.deepEqual(editorParams('?tabId=9'), { isEditor: false, requestId: null, flowId: null, section: null, tabId: 9 });
});

test('opens a new tab when there is no editor page', async () => {
  const chrome = fakeChrome();
  await openEditorTab(chrome, { requestId: 'a', tabId: 7 });
  assert.deepEqual(named(chrome, 'tabs.create'), [['tabs.create', { url: `${BASE}src/panel/panel.html?window=1&request=a&tabId=7` }]]);
  assert.equal(named(chrome, 'windows.create').length, 0);
  assert.deepEqual(named(chrome, 'getContexts'), [['getContexts', { contextTypes: ['TAB'] }]]);
  assert.equal(named(chrome, 'set').length, 0);
});

test('reuses the open tab: says which request, then activates it and focuses its window', async () => {
  const chrome = fakeChrome({ contexts: [{ documentUrl: `${BASE}src/panel/panel.html?window=1&request=old`, tabId: 9, windowId: 42 }] });
  await openEditorTab(chrome, { requestId: 'b', tabId: 7 });
  const [[, { reveal }]] = named(chrome, 'set');
  assert.equal(reveal.requestId, 'b');
  assert.equal(reveal.tabId, 7);
  assert.equal(typeof reveal.at, 'number');
  assert.deepEqual(chrome.calls.map(c => c[0]), ['getContexts', 'set', 'tabs.update', 'windows.update']);
  assert.deepEqual(named(chrome, 'tabs.update'), [['tabs.update', 9, { active: true }]]);
  assert.deepEqual(named(chrome, 'windows.update'), [['windows.update', 42, { focused: true }]]);
});

test('other extension tabs are not taken for the editor page', async () => {
  const chrome = fakeChrome({ contexts: [
    { documentUrl: `${BASE}src/panel/panel.html`, tabId: 1, windowId: 1 },
    { documentUrl: `${BASE}src/grant/grant.html?window=1`, tabId: 2, windowId: 2 },
  ] });
  await openEditorTab(chrome, { requestId: 'a' });
  assert.equal(named(chrome, 'tabs.create').length, 1);
  assert.equal(named(chrome, 'tabs.update').length, 0);
});

test('opens a new tab when the old one cannot be activated', async () => {
  const chrome = fakeChrome({ failTabUpdate: true, contexts: [{ documentUrl: `${BASE}src/panel/panel.html?window=1&request=old`, tabId: 9, windowId: 42 }] });
  await openEditorTab(chrome, { requestId: 'a' });
  assert.equal(named(chrome, 'tabs.create').length, 1);
});

test('section travels through the url, the params and the reveal', async () => {
  assert.equal(editorUrl(null, null, { section: 'compare' }), 'src/panel/panel.html?window=1&section=compare');
  assert.equal(editorParams('?window=1&section=compare').section, 'compare');
  const chrome = fakeChrome({ contexts: [{ documentUrl: `${BASE}src/panel/panel.html?window=1`, tabId: 9, windowId: 42 }] });
  await openEditorTab(chrome, { section: 'compare', tabId: 7 });
  assert.equal(named(chrome, 'set')[0][1].reveal.section, 'compare');
});

test('the editor tab says so when it cannot tell which site a mock should run on', () => {
  for (const origin of [null, undefined, 'null', 'chrome://extensions']) {
    assert.match(unknownSiteNotice({ isEditorWindow: true, origin }), /this tab can’t tell which site.*Enable here/);
  }
  assert.equal(unknownSiteNotice({ isEditorWindow: true, origin: 'https://shop.test' }), null);
  assert.equal(unknownSiteNotice({ isEditorWindow: false, origin: null }), null);
  assert.equal(unknownSiteNotice({ origin: null }), null);
});

test('flow id round-trips through the editor url and is revealed', async () => {
  const url = editorUrl(null, 7, { flowId: 'f1' });
  assert.equal(url, 'src/panel/panel.html?window=1&flow=f1&tabId=7');
  assert.deepEqual(editorParams(url.split('?')[1]), { isEditor: true, requestId: null, flowId: 'f1', section: null, tabId: 7 });
  assert.equal(editorParams('window=1&request=a').flowId, null);
  const chrome = fakeChrome({ contexts: [{ documentUrl: BASE + url, tabId: 3, windowId: 3 }] });
  await openEditorTab(chrome, { flowId: 'f2', tabId: 7 });
  assert.equal(named(chrome, 'set')[0][1].reveal.flowId, 'f2');
});
