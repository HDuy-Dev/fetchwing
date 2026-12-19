// A full backup of the workspace as one JSON file. Secret values are included;
// flow screenshots (kept in IndexedDB) are not.

import { newRequest } from './model.js';

const isObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const live = map => Object.fromEntries(Object.entries(map ?? {}).filter(([, e]) => !e.deleted));

export function makeBackup(ws) {
  const items = structuredClone(live(ws.items));
  for (const item of Object.values(items)) if (item.mock) item.mock.enabled = false;
  return { fetchwing: 'backup', version: 1, items, environments: structuredClone(live(ws.environments)), flows: structuredClone(live(ws.flows)) };
}

const arrays = (e, keys) => keys.every(k => e[k] === undefined || (Array.isArray(e[k]) && e[k].every(isObject)));

function request(r) {
  const out = { ...newRequest(), ...r };
  const ok = [out.method, out.url, out.script].every(v => typeof v === 'string')
    && Array.isArray(out.headers) && isObject(out.body) && Array.isArray(out.body.fields) && isObject(out.mock);
  return ok ? { ...out, mock: { ...newRequest().mock, ...out.mock, enabled: false } } : null;
}

const CHECKS = {
  items: e => (e.type === 'request' ? request(e) : ['collection', 'folder'].includes(e.type) ? e : null),
  environments: e => (Array.isArray(e.vars) && e.vars.every(v => isObject(v) && typeof v.key === 'string' && typeof v.value === 'string') ? e : null),
  flows: e => (Array.isArray(e.blocks) && Array.isArray(e.edges) && arrays(e, ['blocks', 'edges', 'notes', 'images', 'arrows']) ? e : null),
};

// The file comes from outside: returns a cleaned copy, or null when anything is off.
export function parseBackup(file) {
  if (!isObject(file) || file.fetchwing !== 'backup' || file.version !== 1) return null;
  const out = { fetchwing: 'backup', version: 1 };
  for (const [name, check] of Object.entries(CHECKS)) {
    if (!isObject(file[name])) return null;
    out[name] = {};
    for (const [id, entry] of Object.entries(file[name])) {
      if (id === '__proto__' || !isObject(entry) || entry.id !== id || typeof entry.name !== 'string') return null;
      const clean = check(entry);
      if (!clean) return null;
      out[name][id] = { ...clean, deleted: false };
    }
  }
  return out;
}
