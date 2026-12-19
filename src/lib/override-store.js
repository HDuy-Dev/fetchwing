// The overrides as kept in chrome.storage.local (device only, never synced):
// { [matchKey]: { method, url, updatedAt, changes: [{ path, value }] } }

import { matchKey } from './match.js';
import { applyChanges, valueText, pathProblem } from './override.js';

const samePath = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const inside = (path, parent) => path.length > parent.length && samePath(path.slice(0, parent.length), parent);

// Sets one value; `value: null` removes the change at `path`. A value set on an
// object or list replaces it, so the changes inside it go: a parent always
// comes before the changes within it.
export function setChange(overrides, { method, url, path, value }, now) {
  const key = matchKey(method, url);
  const changes = (overrides[key]?.changes ?? []).filter(c => value === null || !inside(c.path, path));
  const at = changes.findIndex(c => samePath(c.path, path));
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

// Undo of a removal. One made again in the meantime is newer and stays.
export const restoreOverrides = (overrides, removed) => ({ ...removed, ...overrides });

// The change that typing `raw` at `path` makes to the server's body:
// { value } (null: nothing to change) or { error }.
export function changeFor(serverText, changes, path, raw) {
  const typed = valueText(raw);
  if (!typed.ok) return { error: typed.error };
  const base = applyChanges(serverText, changes.filter(c => !samePath(c.path, path))).text;
  const result = applyChanges(base, [{ path, value: typed.value }]);
  if (!result.applied) return { error: pathProblem(base, path) };
  return { value: result.text === base ? null : typed.value };
}

// What the page gets of `changes`, given the response the server sent.
export function changedLine(serverText, changes) {
  const n = applyChanges(serverText, changes).applied;
  if (!n) return 'Your changes no longer fit this response.';
  const lost = changes.length - n;
  return `The page gets ${n} changed value${n === 1 ? '' : 's'}.${lost ? ` ${lost} no longer fit${lost === 1 ? 's' : ''} this response.` : ''}`;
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
