// Loaded as soon as DevTools opens: adds the panel and records the inspected page's requests,
// so nothing is missed while another DevTools tab is in front.

import { toRecord, hitToRecord, bodySkip, createCaptureStore, followNavigation, syncUnfinished } from './lib/capture.js';

// The panel writes this; read here so it applies from the first request.
const store = createCaptureStore({ preserve: localStorage.getItem('fw.preserveLog') === '1' });

followNavigation(chrome.devtools.network, store);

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
