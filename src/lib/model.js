// Workspace: collections → folders → requests, plus environments.
// Item: { id, type: 'collection'|'folder'|'request', parentId, order, name, updatedAt, deleted, ...request fields }
// Environment: { id, name, order, vars: [{key, value, secret}], updatedAt, deleted }
// Flow: { id, name, order, updatedAt, deleted, blocks: [{ id, kind: 'request', requestId, x, y, outputs: [{name, path}] }], edges: [{ from, to }],
//   notes?: [{ id, x, y, w, h, color, doc }], images?: [{ id, x, y, w, h }], arrows?: [{ from, to }] }
// An arrow joins an image to another image or a block (see flow-image.js).
// A request may have docs: the Docs tab's rich text, as an editor JSON document (see flow-note.js).

import { arrowsOf, validArrow } from './flow-image.js';
import { parseBackup } from './backup.js';
import { isPristine } from './sync-merge.js';

export const newId = () => crypto.randomUUID();

export function newRequest(fields = {}) {
  return {
    method: 'GET',
    url: '',
    headers: [],
    body: { mode: 'none', raw: '', fields: [] },
    script: '',
    mock: { enabled: false, status: 200, headers: [], body: '', delayMs: 0 },
    ...fields,
  };
}

// Same method, URL, headers, body and script (a request saved before scripts existed has none).
const CONTENT_FIELDS = ['method', 'url', 'headers', 'body'];
export const sameRequestContent = (a, b) => CONTENT_FIELDS.every(k => JSON.stringify(a[k]) === JSON.stringify(b[k]))
  && (a.script ?? '') === (b.script ?? '');

export function emptyWorkspace() {
  const collectionId = newId();
  const envId = newId();
  return {
    items: {
      [collectionId]: { id: collectionId, type: 'collection', parentId: null, order: 0, name: 'My Collection', updatedAt: 0, deleted: false },
    },
    environments: {
      [envId]: { id: envId, name: 'Local', order: 0, vars: [], updatedAt: 0, deleted: false },
    },
    activeEnvId: envId,
    flows: {},
  };
}

export function children(ws, parentId) {
  return Object.values(ws.items)
    .filter(i => i.parentId === parentId && !i.deleted)
    .sort((a, b) => a.order - b.order);
}

export function liveRequests(ws) {
  return Object.values(ws.items).filter(i => i.type === 'request' && !i.deleted);
}

export function liveEnvironments(ws) {
  return Object.values(ws.environments).filter(e => !e.deleted).sort((a, b) => a.order - b.order);
}

export function liveFlows(ws) {
  return Object.values(ws.flows ?? {}).filter(f => !f.deleted).sort((a, b) => a.order - b.order);
}

// Live collections and folders, depth-first: the choices for "add requests to".
export function containerOptions(ws) {
  const out = [];
  const walk = (parentId, depth) => {
    for (const item of children(ws, parentId)) {
      if (item.type === 'request') continue;
      out.push({ id: item.id, label: item.name, depth });
      walk(item.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function pathOf(ws, id) {
  const names = [];
  for (let item = ws.items[id]; item; item = ws.items[item.parentId]) names.unshift(item.name);
  return names;
}

function validEdges(blocks, edges) {
  const ids = new Set(blocks.map(b => b.id));
  const seen = new Set();
  for (const { from, to } of edges) {
    const key = `${from}\0${to}`;
    if (from === to || !ids.has(from) || !ids.has(to) || seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

function hasCycle(edges) {
  const out = new Map();
  for (const { from, to } of edges) out.set(from, [...(out.get(from) ?? []), to]);
  const state = new Map(); // 1 = on the DFS stack, 2 = done
  const visit = id => {
    if (state.get(id) === 1) return true;
    if (state.get(id) === 2) return false;
    state.set(id, 1);
    for (const to of out.get(id) ?? []) if (visit(to)) return true;
    state.set(id, 2);
    return false;
  };
  return [...out.keys()].some(visit);
}

const isContainer = item => item && !item.deleted && (item.type === 'collection' || item.type === 'folder');
const REQUEST_FIELDS = ['method', 'url', 'headers', 'body', 'script', 'docs', 'name'];
const MOCK_FIELDS = ['status', 'headers', 'body', 'delayMs'];
const NOTE_FIELDS = ['x', 'y', 'w', 'h', 'color', 'doc'];
const IMAGE_FIELDS = ['x', 'y', 'w', 'h'];
export const MAX_IMPORT_ITEMS = 5000;

function isDescendant(ws, id, ancestorId) {
  for (let item = ws.items[id]; item; item = ws.items[item.parentId]) {
    if (item.id === ancestorId) return true;
  }
  return false;
}

// Pure: returns { workspace } with new objects, or { error }.
export function applyMutation(ws, m, now) {
  const next = { items: { ...ws.items }, environments: { ...ws.environments }, activeEnvId: ws.activeEnvId, flows: { ...(ws.flows ?? {}) } };
  const touch = (id, patch) => { next.items[id] = { ...next.items[id], ...patch, updatedAt: now }; };
  const touchEnv = (id, patch) => { next.environments[id] = { ...next.environments[id], ...patch, updatedAt: now }; };
  const touchFlow = (id, patch) => { next.flows[id] = { ...next.flows[id], ...patch, updatedAt: now }; };
  const liveFlow = id => next.flows[id] && !next.flows[id].deleted ? next.flows[id] : null;
  const live = id => next.items[id] && !next.items[id].deleted ? next.items[id] : null;
  const liveEnv = id => next.environments[id] && !next.environments[id].deleted ? next.environments[id] : null;
  const reorder = (parentId, ids) => ids.forEach((id, order) => {
    if (next.items[id].order !== order || next.items[id].parentId !== parentId) touch(id, { parentId, order });
  });

  switch (m.type) {
    case 'addItem': {
      const valid = m.itemType === 'collection' ? m.parentId === null : isContainer(live(m.parentId));
      if (!valid || !['collection', 'folder', 'request'].includes(m.itemType)) return { error: 'invalid_parent' };
      const order = children(next, m.parentId).length;
      const name = String(m.name ?? '').trim() || 'Untitled';
      const base = { id: m.id, type: m.itemType, parentId: m.parentId, order, name, updatedAt: now, deleted: false };
      next.items[m.id] = m.itemType === 'request' ? { ...base, ...newRequest(m.fields) } : base;
      return { workspace: next };
    }
    // A whole imported tree in one save. Every field is copied by name, so a file can't set ids' order,
    // deleted flags or an enabled mock. Any bad item rejects the lot.
    case 'importItems': {
      const items = Array.isArray(m.items) ? m.items : [];
      if (items.length > MAX_IMPORT_ITEMS) return { error: 'too_many_items' };
      for (const it of items) {
        if (!it || !['collection', 'folder', 'request'].includes(it.type)) return { error: 'invalid_item' };
        if (typeof it.id !== 'string' || !it.id || next.items[it.id]) return { error: 'invalid_id' };
        const parentId = it.parentId ?? null;
        if (it.type === 'collection' ? parentId !== null : !isContainer(live(parentId))) return { error: 'invalid_parent' };
        const base = { id: it.id, type: it.type, parentId, order: children(next, parentId).length, name: String(it.name ?? '').trim() || 'Untitled', updatedAt: now, deleted: false };
        if (it.type !== 'request') { next.items[it.id] = base; continue; }
        const fields = {};
        for (const k of REQUEST_FIELDS) if (k !== 'name' && k in it) fields[k] = it[k];
        const mock = { ...newRequest().mock };
        for (const k of MOCK_FIELDS) if (it.mock && k in it.mock) mock[k] = it.mock[k];
        next.items[it.id] = { ...base, ...newRequest(fields), mock };
      }
      return { workspace: next };
    }
    // Adds what this device is missing or has deleted; anything it still has stays as it is.
    case 'restoreBackup': {
      const data = parseBackup(m.data);
      if (!data) return { error: 'invalid_backup' };
      // The untouched defaults of a fresh device would sit next to the restored ones.
      if (isPristine(next)) { next.items = {}; next.environments = {}; }
      next.flows ??= {};
      for (const map of ['items', 'environments', 'flows']) {
        for (const [id, entry] of Object.entries(data[map])) {
          if (!next[map][id] || next[map][id].deleted) next[map][id] = { ...entry, updatedAt: now };
        }
      }
      if (!next.environments[next.activeEnvId] || next.environments[next.activeEnvId].deleted) next.activeEnvId = liveEnvironments(next)[0]?.id ?? null;
      return { workspace: next };
    }
    case 'renameItem': {
      if (!live(m.id)) return { error: 'not_found' };
      const name = String(m.name ?? '').trim();
      if (!name) return { error: 'empty_name' };
      touch(m.id, { name });
      return { workspace: next };
    }
    case 'updateRequest': {
      const item = live(m.id);
      if (!item || item.type !== 'request') return { error: 'not_found' };
      const patch = {};
      for (const k of REQUEST_FIELDS) if (k in m.patch) patch[k] = m.patch[k];
      if ('name' in patch && !String(patch.name).trim()) return { error: 'empty_name' };
      touch(m.id, patch);
      return { workspace: next };
    }
    case 'moveItem': {
      const item = live(m.id);
      if (!item) return { error: 'not_found' };
      const toRoot = m.parentId === null;
      if (toRoot !== (item.type === 'collection')) return { error: 'invalid_move' };
      if (!toRoot && (!isContainer(live(m.parentId)) || isDescendant(next, m.parentId, m.id))) return { error: 'invalid_move' };
      const oldParent = item.parentId;
      const siblings = children(next, m.parentId).map(i => i.id).filter(id => id !== m.id);
      siblings.splice(Math.max(0, Math.min(m.order, siblings.length)), 0, m.id);
      reorder(m.parentId, siblings);
      if (oldParent !== m.parentId) reorder(oldParent, children(next, oldParent).map(i => i.id).filter(id => id !== m.id));
      return { workspace: next };
    }
    case 'deleteItem': {
      if (!live(m.id)) return { error: 'not_found' };
      const stack = [m.id];
      while (stack.length) {
        const id = stack.pop();
        stack.push(...children(next, id).map(i => i.id));
        touch(id, { deleted: true });
      }
      return { workspace: next };
    }
    case 'updateMock':
    case 'setMockEnabled': {
      const item = live(m.id);
      if (!item || item.type !== 'request') return { error: 'not_found' };
      const patch = {};
      if (m.type === 'setMockEnabled') {
        patch.enabled = Boolean(m.enabled);
        // Remembered so the mock stays in the Mocks lists after it is turned off.
        if (patch.enabled) patch.everEnabled = true;
      }
      else for (const k of MOCK_FIELDS) if (k in m.patch) patch[k] = m.patch[k];
      touch(m.id, { mock: { ...item.mock, ...patch } });
      return { workspace: next };
    }
    case 'disableAllMocks': {
      for (const r of liveRequests(next)) {
        if (r.mock.enabled) touch(r.id, { mock: { ...r.mock, enabled: false } });
      }
      return { workspace: next };
    }
    case 'addEnvironment': {
      const order = liveEnvironments(next).length;
      next.environments[m.id] = { id: m.id, name: String(m.name ?? '').trim() || 'Environment', order, vars: [], updatedAt: now, deleted: false };
      return { workspace: next };
    }
    case 'updateEnvironment': {
      if (!liveEnv(m.id)) return { error: 'not_found' };
      const patch = {};
      if ('name' in m.patch) {
        const name = String(m.patch.name).trim();
        if (!name) return { error: 'empty_name' };
        patch.name = name;
      }
      if ('vars' in m.patch) patch.vars = m.patch.vars.map(v => ({ key: String(v.key), value: String(v.value), secret: Boolean(v.secret) }));
      touchEnv(m.id, patch);
      return { workspace: next };
    }
    case 'applyEnvChanges': {
      const env = liveEnv(m.id);
      if (!env) return { error: 'not_found' };
      const vars = env.vars.map(v => ({ ...v }));
      for (const c of m.changes ?? []) {
        const key = String(c.key ?? '');
        if (!key) continue;
        // {{key}} resolves to the last row with that key, so set that one and unset them all.
        const at = vars.findLastIndex(v => v.key === key);
        if (c.op === 'unset') { for (let i = vars.length - 1; i >= 0; i--) if (vars[i].key === key) vars.splice(i, 1); }
        else if (c.op === 'set') {
          const value = String(c.value ?? '');
          if (at === -1) vars.push({ key, value, secret: false });
          else vars[at] = { ...vars[at], value };
        }
      }
      touchEnv(m.id, { vars });
      return { workspace: next };
    }
    case 'deleteEnvironment': {
      if (!liveEnv(m.id)) return { error: 'not_found' };
      touchEnv(m.id, { deleted: true });
      if (next.activeEnvId === m.id) next.activeEnvId = liveEnvironments(next)[0]?.id ?? null;
      return { workspace: next };
    }
    case 'setActiveEnv': {
      if (m.id !== null && !liveEnv(m.id)) return { error: 'not_found' };
      next.activeEnvId = m.id;
      return { workspace: next };
    }
    case 'addFlow': {
      const order = liveFlows(next).length;
      next.flows[m.id] = { id: m.id, name: String(m.name ?? '').trim() || 'Untitled flow', order, updatedAt: now, deleted: false, blocks: [], edges: [], notes: [], images: [], arrows: [] };
      return { workspace: next };
    }
    case 'updateFlow': {
      const flow = liveFlow(m.id);
      if (!flow) return { error: 'not_found' };
      const patch = {};
      if ('name' in m.patch) {
        const name = String(m.patch.name).trim();
        if (!name) return { error: 'empty_name' };
        patch.name = name;
      }
      if ('blocks' in m.patch) patch.blocks = m.patch.blocks;
      if ('edges' in m.patch) patch.edges = m.patch.edges;
      const blocks = patch.blocks ?? flow.blocks;
      const edges = patch.edges ?? flow.edges;
      if (!validEdges(blocks, edges)) return { error: 'invalid_edge' };
      if (hasCycle(edges)) return { error: 'cycle' };
      if (patch.blocks) patch.arrows = arrowsOf({ ...flow, blocks: patch.blocks });
      touchFlow(m.id, patch);
      return { workspace: next };
    }
    // One block's fields, merged into its latest saved copy, so saves sent from a stale view
    // (a script edit, then an outputs edit) don't undo each other.
    case 'updateBlock': {
      const flow = liveFlow(m.id);
      if (!flow) return { error: 'not_found' };
      if (!flow.blocks.some(b => b.id === m.blockId)) return { error: 'not_found' };
      const { id: _ignored, ...patch } = m.patch || {};
      touchFlow(m.id, { blocks: flow.blocks.map(b => (b.id === m.blockId ? { ...b, ...patch } : b)) });
      return { workspace: next };
    }
    // Notes change one at a time, so a save sent from a stale view can't undo another note's text.
    case 'addNote': {
      const flow = liveFlow(m.id);
      if (!flow) return { error: 'not_found' };
      touchFlow(m.id, { notes: [...(flow.notes ?? []), m.note] });
      return { workspace: next };
    }
    case 'updateNote': {
      const flow = liveFlow(m.id);
      if (!flow?.notes?.some(n => n?.id === m.noteId)) return { error: 'not_found' };
      const patch = {};
      for (const k of NOTE_FIELDS) if (k in (m.patch || {})) patch[k] = m.patch[k];
      touchFlow(m.id, { notes: flow.notes.map(n => (n?.id === m.noteId ? { ...n, ...patch } : n)) });
      return { workspace: next };
    }
    case 'removeNote': {
      const flow = liveFlow(m.id);
      if (!flow?.notes?.some(n => n?.id === m.noteId)) return { error: 'not_found' };
      touchFlow(m.id, { notes: flow.notes.filter(n => n?.id !== m.noteId) });
      return { workspace: next };
    }
    // Images and arrows change one at a time too.
    case 'addImage': {
      const flow = liveFlow(m.id);
      if (!flow) return { error: 'not_found' };
      touchFlow(m.id, { images: [...(flow.images ?? []), m.image] });
      return { workspace: next };
    }
    case 'updateImage': {
      const flow = liveFlow(m.id);
      if (!flow?.images?.some(i => i?.id === m.imageId)) return { error: 'not_found' };
      const patch = {};
      for (const k of IMAGE_FIELDS) if (k in (m.patch || {})) patch[k] = m.patch[k];
      touchFlow(m.id, { images: flow.images.map(i => (i?.id === m.imageId ? { ...i, ...patch } : i)) });
      return { workspace: next };
    }
    case 'removeImage': {
      const flow = liveFlow(m.id);
      if (!flow?.images?.some(i => i?.id === m.imageId)) return { error: 'not_found' };
      touchFlow(m.id, {
        images: flow.images.filter(i => i?.id !== m.imageId),
        arrows: arrowsOf(flow).filter(a => a.from !== m.imageId && a.to !== m.imageId),
      });
      return { workspace: next };
    }
    case 'addArrow': {
      const flow = liveFlow(m.id);
      if (!flow) return { error: 'not_found' };
      const arrows = arrowsOf(flow);
      if (!validArrow(flow, m.arrow, arrows)) return { error: 'invalid_arrow' };
      touchFlow(m.id, { arrows: [...arrows, { from: m.arrow.from, to: m.arrow.to }] });
      return { workspace: next };
    }
    case 'removeArrow': {
      const flow = liveFlow(m.id);
      if (!flow) return { error: 'not_found' };
      const arrows = arrowsOf(flow);
      const rest = arrows.filter(a => !(a.from === m.arrow?.from && a.to === m.arrow?.to));
      if (rest.length === arrows.length) return { error: 'not_found' };
      touchFlow(m.id, { arrows: rest });
      return { workspace: next };
    }
    case 'deleteFlow': {
      if (!liveFlow(m.id)) return { error: 'not_found' };
      touchFlow(m.id, { deleted: true });
      return { workspace: next };
    }
    default:
      return { error: 'bad_mutation' };
  }
}
