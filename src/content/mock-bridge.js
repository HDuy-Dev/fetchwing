// Isolated-world bridge: hands the enabled mocks from extension storage to
// the page runtime (mock-main.js) and keeps it updated. Also tells the page hooks
// and the recorder (recorder.js) whether this tab is recording.
(() => {
  if (window.__fetchwingBridge) return;
  window.__fetchwingBridge = true;

  // null until storage has answered: posting an empty list early would tell
  // the page "no mocks" and let its first requests through.
  let latest = null;
  const post = () => {
    if (latest) window.postMessage({ source: 'fetchwing-bridge', type: 'mocks', ...latest }, '*');
  };
  const list = map => Object.entries(map || {}).map(([key, o]) => ({ key, changes: o.changes }));

  chrome.storage.local.get(['activeMocks', 'overrides']).then(({ activeMocks, overrides }) => {
    latest = { mocks: activeMocks || [], overrides: list(overrides) };
    post();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    // Before the first read answers, that read will return the newer values anyway.
    if (area !== 'local' || !latest || !(changes.activeMocks || changes.overrides)) return;
    latest = {
      mocks: changes.activeMocks ? changes.activeMocks.newValue || [] : latest.mocks,
      overrides: changes.overrides ? list(changes.overrides.newValue) : latest.overrides,
    };
    post();
  });

  // null until the background answers. Only its answer counts: the page can post
  // the same 'recording' message itself, so the page's word is never trusted here.
  let recording = null;
  const postRecording = () => {
    if (recording !== null) window.postMessage({ source: 'fetchwing-bridge', type: 'recording', on: recording }, '*');
  };
  // id: the recording the background named; the recorder sends it with every chunk.
  const setRecording = (on, id = null) => {
    recording = on;
    window.__fetchwingRecordingOn = on; // for a recorder.js that loads after this
    window.__fetchwingRecordingId = id;
    window.dispatchEvent(new CustomEvent('fetchwing-recording', { detail: { on, id } }));
    postRecording();
  };
  // The page hooks switch off for good if not told soon, so ask at once.
  if (window !== window.top) setRecording(false);
  else {
    const off = () => setRecording(false);
    try {
      chrome.runtime.sendMessage({ type: 'recHello', url: location.href, title: document.title })
        .then(reply => (reply?.recording === true ? setRecording(true, reply.id) : off()), off);
    } catch { off(); /* extension reloaded */ }
  }

  // The recorder was told to stop (Stop, size cap): switch the page hooks off too.
  window.addEventListener('fetchwing-rec-stop', () => { if (recording) setRecording(false); });

  // The page runtime may start after our first post; resend when it says so.
  window.addEventListener('message', event => {
    if (event.source !== window || event.data?.source !== 'fetchwing-main') return;
    if (event.data.type === 'ready') { post(); postRecording(); }
    if (event.data.type === 'rec' && recording === true) {
      window.dispatchEvent(new CustomEvent('fetchwing-rec', { detail: event.data.item }));
    }
    // What the runtime answered or changed, for the Capture list in DevTools.
    const send = message => {
      try { chrome.runtime.sendMessage(message)?.catch(() => {}); } catch { /* extension reloaded */ }
    };
    if (event.data.type === 'hit') send({ type: 'mockHit', hit: event.data.hit });
    if (event.data.type === 'applied') {
      const { method, url, at } = event.data;
      send({ type: 'overrideApplied', method, url, at });
    }
  });
})();
