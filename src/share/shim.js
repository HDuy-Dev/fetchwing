// Runs before the viewer in the standalone player: the viewer was written for an extension page, so give it
// the few things it touches (chrome.storage, chrome.runtime) as harmless stand-ins, and read the data embedded in the page.
import { decodeShared } from './decode.js';

const noop = () => {};
const memory = new Map();
// A normal web page already has a bare `chrome` object, so fill in what the viewer touches instead of replacing it.
const stubs = {
  storage: {
    local: {
      get: async key => (typeof key === 'string' && memory.has(key) ? { [key]: memory.get(key) } : {}),
      set: async items => { for (const [k, v] of Object.entries(items)) memory.set(k, v); },
    },
    onChanged: { addListener: noop },
  },
  runtime: { sendMessage: async () => ({ ok: false, error: 'Not available in a shared recording' }), getURL: p => p },
};
const host = globalThis.chrome ?? (globalThis.chrome = {});
for (const [name, value] of Object.entries(stubs)) {
  try { Object.defineProperty(host, name, { value, configurable: true, writable: true }); } catch { host[name] = value; }
}

// A file:// page may not be allowed to change its own address; the viewer only does that for its back button.
for (const name of ['pushState', 'replaceState']) {
  const real = history[name].bind(history);
  history[name] = (...args) => { try { real(...args); } catch { /* keep the page as it is */ } };
}

const data = decodeShared(document);
globalThis.__fwShared = data;
globalThis.__fwSharedId = data.id; // the viewer opens this recording instead of reading ?id=
document.documentElement.classList.add('shared');
document.title = `${data.recordings.find(r => r.meta.id === data.id)?.meta.name ?? 'Recording'} · Fetchwing`;
