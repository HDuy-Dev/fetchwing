// Loaded as soon as DevTools opens: adds the panel and records the inspected page's requests,
// so nothing is missed while another DevTools tab is in front.

import { loadHookScript, DRAIN_SCRIPT, STOP_SCRIPT } from './lib/body-hook.js';
import { toRecord, hitToRecord, bodySkip, createCaptureStore, followNavigation, syncUnfinished } from './lib/capture.js';

// The panel writes this; read here so it applies from the first request.
const store = createCaptureStore({ preserve: localStorage.getItem('fw.preserveLog') === '1' });

followNavigation(chrome.devtools.network, store);

// DevTools sometimes gives no body for a fetch or XHR. While recording, hook the page through
// DevTools (no site permission needed) and collect what the hooks read.
const hook = loadHookScript(chrome.runtime.getURL('src/lib/body-runtime.js'));
const inPage = code => new Promise(resolve => chrome.devtools.inspectedWindow.eval(code, resolve));
const install = () => hook.then(inPage).catch(() => {});
let hooked = null;
const sync = () => {
  if (hooked === store.recording()) return;
  hooked = store.recording();
  if (hooked) install(); else inPage(STOP_SCRIPT);
};
sync();
store.subscribe(sync);
// A page that loads anew starts without the hooks. (Requests made before they arrive stay unread:
// the panel's Reload page button hooks the page before its own scripts.)
chrome.devtools.network.onNavigated.addListener(() => store.recording() && install());
setInterval(() => store.recording() && inPage(DRAIN_SCRIPT).then(items => Array.isArray(items) && items.forEach(item => store.pageBody(item))), 1000);
addEventListener('pagehide', () => inPage(STOP_SCRIPT));

chrome.devtools.network.onRequestFinished.addListener(entry => {
  // Reading a body copies it across processes: don't while paused, or for one that won't be shown.
  if (!store.recording()) return;
  const skip = bodySkip(entry);
  if (skip) return store.add(toRecord(entry, '', '', skip));
  entry.getContent((content, encoding) => store.add(toRecord(entry, content, encoding)));
});

// Mocked requests never reach the network, and an override changes a response after it:
// the page runtime reports both.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.tab?.id !== chrome.devtools.inspectedWindow.tabId) return;
  if (msg?.type === 'mockHit') store.add(hitToRecord(msg.hit));
  const { method, url, at } = msg ?? {};
  if (msg?.type === 'overrideApplied' && typeof method === 'string' && typeof url === 'string' && Number.isFinite(at)) store.applied(method, url, at);
});

chrome.devtools.panels.create('Fetchwing', '', 'src/panel/panel.html', panel => {
  // Reading the whole Network log is only worth it while someone is looking.
  let poll = null;
  panel.onHidden.addListener(() => { clearInterval(poll); poll = null; });
  panel.onShown.addListener(win => {
    syncUnfinished(chrome.devtools.network, store);
    poll ??= setInterval(() => syncUnfinished(chrome.devtools.network, store), 1000);
    win.fwCaptureStore = store;
    win.dispatchEvent(new win.Event('fw-capture'));
  });
});
