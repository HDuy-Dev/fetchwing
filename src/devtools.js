// Loaded as soon as DevTools opens: adds the panel and records the inspected page's requests,
// so nothing is missed while another DevTools tab is in front.

import { toRecord, hitToRecord, bodySkip, createCaptureStore } from './lib/capture.js';

// The panel writes this; read here so it applies from the first request.
const store = createCaptureStore({ preserve: localStorage.getItem('fw.preserveLog') === '1' });

// onNavigated also fires for same-document changes (pushState, #hash). The document's own start
// time moves only on a real load, so only that drops what came before it. The 100ms covers the
// navigation request, which the HAR may stamp a moment earlier.
chrome.devtools.network.onNavigated.addListener(() => {
  chrome.devtools.inspectedWindow.eval('performance.timeOrigin', origin => {
    if (typeof origin === 'number') store.newPage(origin - 100);
  });
});

chrome.devtools.network.onRequestFinished.addListener(entry => {
  // Reading a body copies it across processes: don't while paused, or for one that won't be shown.
  if (!store.recording()) return;
  const skip = bodySkip(entry);
  if (skip) return store.add(toRecord(entry, '', '', skip));
  entry.getContent((content, encoding) => store.add(toRecord(entry, content, encoding)));
});

// Mocked requests never reach the network; the page runtime reports them instead.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'mockHit' && sender.tab?.id === chrome.devtools.inspectedWindow.tabId) store.add(hitToRecord(msg.hit));
});

chrome.devtools.panels.create('Fetchwing', '', 'src/panel/panel.html', panel => {
  panel.onShown.addListener(win => {
    win.fwCaptureStore = store;
    win.dispatchEvent(new win.Event('fw-capture'));
  });
});
