// The overrides as kept in chrome.storage.local (device only, never synced):
// { [matchKey]: { method, url, updatedAt, changes: [{ path, value }] } }

import { matchKey } from './match.js';

// Sets one value; `value: null` removes the change at `path`.
export function setChange(overrides, { method, url, path, value }, now) {
  const key = matchKey(method, url);
  const changes = [...overrides[key]?.changes ?? []];
  const at = changes.findIndex(c => JSON.stringify(c.path) === JSON.stringify(path));
  if (value === null) {
    if (at < 0) return overrides;
    changes.splice(at, 1);
  } else if (at < 0) changes.push({ path, value });
  else changes[at] = { path, value };
  if (!changes.length) return removeOverride(overrides, key);
  return { ...overrides, [key]: { method, url, updatedAt: now, changes } };
}

export function removeOverride(overrides, key) {
  const { [key]: _gone, ...rest } = overrides;
  return rest;
}

// What the bar above a captured response says; the first that fits.
export function barState({ override, record, mockLive, siteAllowed }) {
  if (mockLive) return 'mock';
  if (record.mockId !== null) return 'unmocked';
  if (override && !siteAllowed) return 'access';
  if (override && override.updatedAt > record.started) return 'reload';
  if (!override && record.overridden) return 'revert';
  return override ? 'changed' : 'hint';
}
