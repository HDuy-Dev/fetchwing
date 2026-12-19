// Postman Collection v2.1 / Environment files, both ways. Pure: no DOM, no chrome.*.
// Fetchwing-only data (mock, docs) rides along under `_fetchwing`, which Postman ignores.

import { parseBackup } from './backup.js';
import { children, newId } from './model.js';
import { parseCurl, splitCurlCommands } from './curl.js';
import { isSensitiveHeader } from './flow-view.js';

const SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

// ---------- export ----------

// Blanked on export: the shared sensitive-header test plus token-like names (X-Auth-Token, X-CSRF-Token, Proxy-Authorization).
export const isSecretHeader = key => isSensitiveHeader(key) || /token|secret|^proxy-authorization$/i.test(key);
const exportHeader = h => ({ key: h.key, value: isSecretHeader(h.key) ? '' : h.value, disabled: h.enabled === false });
const exportField = f => ({ key: f.key, value: f.value, disabled: f.enabled === false });

function exportBody(body) {
  const mode = body?.mode ?? 'none';
  if (mode === 'json' || mode === 'text') return { mode: 'raw', raw: body.raw ?? '', options: { raw: { language: mode } } };
  if (mode === 'urlencoded') return { mode, urlencoded: (body.fields ?? []).map(exportField) };
  if (mode === 'formdata') return { mode, formdata: (body.fields ?? []).map(f => ({ ...exportField(f), type: 'text' })) };
  return undefined;
}

function exportRequestItem(r) {
  const body = exportBody(r.body);
  const out = {
    name: r.name,
    request: { method: r.method, header: (r.headers ?? []).map(exportHeader), url: { raw: r.url }, ...(body && { body }) },
  };
  if (r.script) out.event = [{ listen: 'test', script: { type: 'text/javascript', exec: r.script.split('\n') } }];
  const mock = r.mock && { ...r.mock, headers: (r.mock.headers ?? []).map(h => (isSecretHeader(h.key) ? { ...h, value: '' } : h)) };
  const extra = { ...(mock && { mock }), ...(r.docs && { docs: r.docs }) };
  if (Object.keys(extra).length) out._fetchwing = extra;
  return out;
}

function exportNode(ws, item) {
  if (item.type === 'request') return exportRequestItem(item);
  return { name: item.name, item: children(ws, item.id).map(c => exportNode(ws, c)) };
}

export function exportCollection(ws, id) {
  const root = ws.items[id];
  return { info: { name: root.name, schema: SCHEMA }, item: children(ws, id).map(c => exportNode(ws, c)) };
}

export function exportRequest(ws, id) {
  const r = ws.items[id];
  return { info: { name: r.name, schema: SCHEMA }, item: [exportRequestItem(r)], _fetchwing: { kind: 'request' } };
}

export function exportEnvironment(env) {
  return {
    name: env.name,
    values: env.vars.map(v => ({ key: v.key, value: v.secret ? '' : v.value, type: v.secret ? 'secret' : 'default', enabled: true })),
    _postman_variable_scope: 'environment',
  };
}

export function exportFileName(name, kind) {
  const clean = String(name ?? '').replace(/[/\\:*?"<>|]/g, '-').trim().slice(0, 80).trim() || 'export';
  return `${clean}.postman_${kind}.json`;
}

// ---------- import ----------

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const MAX_DEPTH = 32;
const MAX_ITEMS = 5000;
const NOT_RECOGNISED = 'Not a cURL command or a Postman collection / environment';

class ImportError extends Error {}

const str = v => (typeof v === 'string' ? v : v == null ? '' : String(v));
const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const name = (v, fallback = 'Untitled') => str(v).trim() || fallback;
const utf8Base64 = s => btoa(Array.from(new TextEncoder().encode(s), b => String.fromCharCode(b)).join(''));

// Postman keeps auth settings as [{ key, value }] lists.
const authParams = a => Object.fromEntries(list(a[a.type]).map(p => [str(p.key), str(p.value)]));

// Returns a header for the auth settings, or null (with the reason counted) when Fetchwing cannot express them.
function authHeader(auth, count) {
  if (!auth || typeof auth !== 'object' || !auth.type || auth.type === 'noauth') return null;
  const p = authParams(auth);
  if (auth.type === 'bearer') return { key: 'Authorization', value: `Bearer ${p.token ?? ''}`, enabled: true };
  if (auth.type === 'basic') return { key: 'Authorization', value: `Basic ${utf8Base64(`${p.username ?? ''}:${p.password ?? ''}`)}`, enabled: true };
  if (auth.type === 'apikey' && (p.in ?? 'header') === 'header' && p.key) return { key: p.key, value: p.value ?? '', enabled: true };
  count('auth');
  return null;
}

function urlOf(request) {
  if (typeof request === 'string') return request;
  const u = request?.url;
  if (typeof u === 'string') return u;
  if (!u || typeof u !== 'object') return '';
  if (typeof u.raw === 'string') return u.raw;
  const host = Array.isArray(u.host) ? u.host.join('.') : str(u.host);
  const path = Array.isArray(u.path) ? u.path.map(str).join('/') : str(u.path);
  const query = list(u.query).filter(q => !q.disabled).map(q => `${str(q.key)}=${str(q.value)}`).join('&');
  return `${u.protocol ? `${str(u.protocol)}://` : ''}${host}${path ? `/${path}` : ''}${query ? `?${query}` : ''}`;
}

const fieldsOf = (entries, count) => list(entries).flatMap(f => {
  if (f.type === 'file') { count('file'); return []; }
  return [{ key: str(f.key), value: str(f.value), enabled: !f.disabled }];
});

function bodyOf(body, count) {
  const none = { mode: 'none', raw: '', fields: [] };
  if (!body || typeof body !== 'object') return none;
  if (body.mode === 'raw') {
    const raw = str(body.raw);
    const lang = body.options?.raw?.language;
    let json = lang === 'json';
    if (!lang) { try { JSON.parse(raw); json = true; } catch { /* plain text */ } }
    return { mode: json ? 'json' : 'text', raw, fields: [] };
  }
  if (body.mode === 'graphql') {
    let variables = {};
    try { variables = JSON.parse(str(body.graphql?.variables) || '{}'); } catch { /* keep {} */ }
    return { mode: 'json', raw: JSON.stringify({ query: str(body.graphql?.query), variables }), fields: [] };
  }
  if (body.mode === 'urlencoded' || body.mode === 'formdata') return { mode: body.mode, raw: '', fields: fieldsOf(body[body.mode], count) };
  if (body.mode === 'file') count('file');
  return none;
}

function scriptOf(events, count) {
  let script = '';
  for (const e of list(events)) {
    if (e.listen === 'prerequest') { count('prerequest'); continue; }
    if (e.listen !== 'test') continue;
    const exec = e.script?.exec;
    script = Array.isArray(exec) ? exec.map(str).join('\n') : str(exec);
  }
  return script;
}

const clampInt = (v, lo, hi, fallback) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.trunc(v))) : fallback);
const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// A file is untrusted: every mock field is coerced to what the mock editor and the page hook expect.
function fetchwingExtras(node) {
  const fw = node._fetchwing;
  if (!isPlainObject(fw)) return {};
  const out = {};
  if (isPlainObject(fw.mock)) {
    out.mock = {
      enabled: false,
      status: clampInt(fw.mock.status, 100, 599, 200),
      headers: list(fw.mock.headers).map(h => ({ key: str(h.key), value: str(h.value) })),
      body: str(fw.mock.body),
      delayMs: clampInt(fw.mock.delayMs, 0, 60000, 0),
    };
  }
  if (isPlainObject(fw.docs)) out.docs = fw.docs;
  return out;
}

const COUNT_LABELS = {
  prerequest: n => `${plural(n, 'pre-request script')} skipped`,
  auth: n => `${plural(n, 'unsupported auth setting')} skipped`,
  file: n => `${plural(n, 'file field')} skipped`,
  disabled: n => `${plural(n, 'disabled variable')} skipped`,
};

function counter() {
  const counts = {};
  const count = k => { counts[k] = (counts[k] ?? 0) + 1; };
  const warnings = () => Object.entries(counts).map(([k, n]) => COUNT_LABELS[k](n));
  return { count, warnings };
}

function importCollection(file, singleRequest) {
  const { count, warnings } = counter();
  const items = [];
  const add = item => {
    if (items.length >= MAX_ITEMS) throw new ImportError(`More than ${MAX_ITEMS} items`);
    items.push(item);
  };
  const root = singleRequest ? null : { id: newId(), type: 'collection', parentId: null, name: name(file.info?.name, 'Imported') };
  if (root) add(root);

  const walk = (nodes, parentId, depth, inherited) => {
    if (depth > MAX_DEPTH) throw new ImportError(`Folders are nested deeper than ${MAX_DEPTH} levels`);
    for (const node of list(nodes)) {
      if (Array.isArray(node.item)) {
        const folder = { id: newId(), type: 'folder', parentId, name: name(node.name) };
        add(folder);
        walk(node.item, folder.id, depth + 1, node.auth && node.auth.type !== 'inherit' ? node.auth : inherited);
      } else if (node.request !== undefined) {
        const request = node.request && typeof node.request === 'object' ? node.request : {};
        let auth = request.auth ?? inherited;
        if (auth?.type === 'inherit') auth = inherited;
        const headers = list(request.header).map(h => ({ key: str(h.key), value: str(h.value), enabled: !h.disabled }));
        const ah = authHeader(auth, count);
        if (ah && !headers.some(h => h.key.toLowerCase() === ah.key.toLowerCase())) headers.push(ah);
        add({
          id: newId(), type: 'request', parentId, name: name(node.name),
          method: name(request.method, 'GET').toUpperCase(), url: urlOf(node.request), headers,
          body: bodyOf(request.body, count), script: scriptOf(node.event, count), ...fetchwingExtras(node),
        });
      }
    }
  };
  walk(file.item, root?.id ?? null, 0, file.auth);
  const requests = items.filter(i => i.type === 'request').length;
  if (singleRequest) return { kind: 'requests', items, warnings: warnings() };
  const variables = list(file.variable).filter(v => !v.disabled && str(v.key)).map(v => ({ key: str(v.key), value: str(v.value), secret: false }));
  return { kind: 'collection', name: root.name, items, variables, requests, warnings: warnings() };
}

function importEnvironment(file) {
  const { count, warnings } = counter();
  const vars = [];
  for (const v of list(file.values)) {
    if (v.enabled === false) { count('disabled'); continue; }
    if (str(v.key)) vars.push({ key: str(v.key), value: str(v.value), secret: v.type === 'secret' });
  }
  return { kind: 'environment', name: name(file.name, 'Imported environment'), vars, warnings: warnings() };
}

// The tree shows the method, so a cURL request is named by its path.
function curlName(url) {
  try { return new URL(url).pathname; } catch { return url.slice(0, 60); }
}

function importCurl(text) {
  const commands = splitCurlCommands(text);
  const items = [];
  let skipped = 0;
  for (const command of commands) {
    const p = parseCurl(command);
    if (p.error) { skipped++; continue; }
    const headers = [...p.headers];
    if (p.cookie) headers.push({ key: 'Cookie', value: p.cookie, enabled: true });
    items.push({ id: newId(), type: 'request', parentId: null, name: curlName(p.url), method: p.method, url: p.url, headers, body: p.body, script: '' });
  }
  if (!items.length) return { error: commands.length ? `No valid cURL commands (skipped ${skipped})` : 'No cURL commands found' };
  const warnings = skipped ? [`${plural(skipped, 'invalid cURL command')} skipped`] : [];
  return { kind: 'requests', items, warnings };
}

// text → { kind: 'collection' | 'requests' | 'environment', ..., warnings } or { error }.
export function parseImport(text) {
  const trimmed = str(text).trim();
  if (/^curl(\.exe)?\s/i.test(trimmed)) return importCurl(trimmed);
  let file;
  try { file = JSON.parse(trimmed); } catch { return { error: NOT_RECOGNISED }; }
  if (!file || typeof file !== 'object' || Array.isArray(file)) return { error: NOT_RECOGNISED };
  try {
    if (file.fetchwing === 'backup') {
      const data = parseBackup(file);
      return data ? { kind: 'backup', data, warnings: [] } : { error: 'This backup file is damaged or from a newer version' };
    }
    if (file.info && typeof file.info === 'object') {
      if (!Array.isArray(file.item)) return { error: 'The collection has no item list' };
      return importCollection(file, file._fetchwing?.kind === 'request');
    }
    if (Array.isArray(file.values)) return importEnvironment(file);
  } catch (err) {
    return { error: err instanceof ImportError ? err.message : 'Could not read this file' };
  }
  return { error: NOT_RECOGNISED };
}

// Requests from cURL or a request file arrive parentless; this puts them in the chosen container.
export const attachTo = (items, parentId) => items.map(i => (i.parentId === null ? { ...i, parentId } : i));

export function describeImport(r) {
  if (r.kind === 'backup') {
    const count = (map, word, test = () => true) => plural(Object.values(r.data[map]).filter(test).length, word);
    return `Backup · ${count('items', 'request', i => i.type === 'request')}, ${count('environments', 'environment')}, ${count('flows', 'flow')}`;
  }
  if (r.kind === 'collection') return `Collection · ${plural(r.requests, 'request')}`;
  if (r.kind === 'environment') return `Environment · ${plural(r.vars.length, 'variable')}`;
  return plural(r.items.filter(i => i.type === 'request').length, 'request');
}
