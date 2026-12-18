// Pure helpers for the recorder content script (scripts/recorder-entry.js, bundled into
// src/content/recorder.js by `npm run vendor`).

// rrweb enum values (EventType.IncrementalSnapshot, IncrementalSource.MouseInteraction/Input, MouseInteractions.Click)
const INCREMENTAL = 3;
const SOURCE_MOUSE = 2;
const MOUSE_CLICK = 2;
const SOURCE_INPUT = 5;

export function createBatcher({ send, maxItems = 200, maxWaitMs = 1000, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let items = [];
  let timer = null;
  function flush() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    if (!items.length) return;
    const out = items;
    items = [];
    send(out);
  }
  return {
    add(chunk) {
      items.push(chunk);
      if (items.length >= maxItems) flush();
      else if (timer === null) timer = setTimer(flush, maxWaitMs);
    },
    flush,
  };
}

// The background answers a recChunk with { stop: true } once it has ended the recording
// (size cap, Stop pressed). Anything else, errors included, means keep going.
export const saysStop = reply => reply?.stop === true;

export function needsSnapshot(e) {
  if (e?.type !== INCREMENTAL) return false;
  return (e.data?.source === SOURCE_MOUSE && e.data.type === MOUSE_CLICK) || e.data?.source === SOURCE_INPUT;
}

function readArea(win, name) {
  const out = {};
  try {
    const s = win[name];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      out[k] = s.getItem(k);
    }
  } catch {
    // Storage can be blocked (sandboxed or third-party settings): show it as empty.
  }
  return out;
}

const decode = s => { try { return decodeURIComponent(s); } catch { return s; } };

export function readStorage(win) {
  let cookie = '';
  try { cookie = win.document.cookie; } catch { /* blocked */ }
  const cookies = cookie ? cookie.split('; ').map(pair => {
    const i = pair.indexOf('=');
    return i < 0 ? ['', decode(pair)] : [decode(pair.slice(0, i)), decode(pair.slice(i + 1))];
  }) : [];
  return { local: readArea(win, 'localStorage'), session: readArea(win, 'sessionStorage'), cookies };
}
