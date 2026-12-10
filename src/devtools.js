// Loaded as soon as DevTools opens: adds the panel and records the inspected page's requests,
// so nothing is missed while another DevTools tab is in front.

import { toRecord, hitToRecord, createCaptureStore } from './lib/capture.js';

const store = createCaptureStore();

chrome.devtools.network.onRequestFinished.addListener(entry => {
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
