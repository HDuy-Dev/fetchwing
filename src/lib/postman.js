// Postman Collection v2.1 / Environment files, both ways. Pure: no DOM, no chrome.*.
// Fetchwing-only data (mock, docs) rides along under `_fetchwing`, which Postman ignores.

import { children } from './model.js';
import { isSensitiveHeader } from './flow-view.js';

const SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

// ---------- export ----------

const exportHeader = h => ({ key: h.key, value: isSensitiveHeader(h.key) ? '' : h.value, disabled: h.enabled === false });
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
  const extra = { ...(r.mock && { mock: r.mock }), ...(r.docs && { docs: r.docs }) };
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
