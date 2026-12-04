// Compares two parsed JSON values into a tree of nodes.
// Node: { key, path, status, a, b, kids?, embedded?, typeChange?, side? }
// status is same | in (a difference below) | changed | added | removed | ignored.
import { parseEmbedded } from './json-text.js';

export const MISSING = Symbol('missing');

const ID_FIELDS = ['id', '_id', 'key'];
const IDENT = /^[A-Za-z_$][\w$]*$/;

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const baseKind = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

export function kindName(v) {
  return typeof v === 'string' && parseEmbedded(v) ? 'JSON string' : baseKind(v);
}

// Leaf differences: changed, added and removed nodes, ignored ones left out.
export function countDiffs(node) {
  if (node.kids) return node.kids.reduce((n, kid) => n + countDiffs(kid), 0);
  return ['changed', 'added', 'removed'].includes(node.status) ? 1 : 0;
}

// Order of the merged children: B's order, each A-only entry right after the
// nearest entry before it in A that is already placed (at the start if none). So a run of
// A-only entries follows the nearest earlier A entry that B also has, in A's order. O(n).
export function mergeKeys(aKeys, bKeys) {
  const inB = new Set(bKeys);
  const start = [];
  const after = new Map(); // B entry -> the A-only entries that follow it
  let bucket = start;
  for (const k of aKeys) {
    if (inB.has(k)) {
      bucket = [];
      after.set(k, bucket);
    } else {
      bucket.push(k);
    }
  }
  const out = start;
  for (const k of bKeys) {
    out.push(k);
    const run = after.get(k);
    if (run) for (const x of run) out.push(x);
  }
  return out;
}

// The field that identifies every element on both sides, or null.
function idField(a, b) {
  const all = [...a, ...b];
  if (!all.every(isObject)) return null;
  return ID_FIELDS.find(field => [a, b].every(list => {
    const ids = list.map(item => item[field]);
    return ids.every(id => typeof id === 'string' || typeof id === 'number')
      && new Set(ids.map(id => JSON.stringify(id))).size === ids.length;
  })) ?? null;
}

// `arrow` marks the step from a string into the JSON it holds.
const withKey = (path, key, arrow) => {
  if (!IDENT.test(key)) return `${path}${arrow ? '→' : ''}[${JSON.stringify(key)}]`;
  return arrow ? `${path}→${key}` : path ? `${path}.${key}` : key;
};
const withBracket = (path, inner, arrow) => `${path}${arrow ? '→' : ''}[${inner}]`;

function diffAt(a, b, key, path, depth, ctx) {
  if (a === MISSING || b === MISSING) {
    return { key, path, status: a === MISSING ? 'added' : 'removed', a, b, side: a === MISSING ? 'b' : 'a' };
  }
  // Below the root, a string holding JSON is compared by what it holds.
  const heldA = depth > 0 && typeof a === 'string' ? parseEmbedded(a) : null;
  const heldB = depth > 0 && typeof b === 'string' ? parseEmbedded(b) : null;
  const embedded = Boolean(heldA && heldB);
  const [x, y] = embedded ? [heldA, heldB] : [a, b];
  const label = v => (depth > 0 ? kindName(v) : baseKind(v));
  const kindA = embedded ? baseKind(x) : label(x);
  const kindB = embedded ? baseKind(y) : label(y);
  const node = { key, path, status: 'same', a, b };
  if (embedded) node.embedded = true;

  const sameKind = baseKind(x) === baseKind(y) && (embedded || (!heldA && !heldB));
  if (sameKind && (Array.isArray(x) || isObject(x))) {
    node.kids = Array.isArray(x) ? arrayKids(x, y, path, depth, ctx, embedded) : objectKids(x, y, path, depth, ctx, embedded);
    if (node.kids.some(k => ['in', 'changed', 'added', 'removed'].includes(k.status))) node.status = 'in';
    return node;
  }
  if (x !== y || kindA !== kindB) {
    node.status = 'changed';
    if (kindA !== kindB) node.typeChange = `${kindA} → ${kindB}`;
  }
  return node;
}

function objectKids(a, b, path, depth, ctx, arrow) {
  return mergeKeys(Object.keys(a), Object.keys(b)).map(k => {
    const va = hasOwn(a, k) ? a[k] : MISSING;
    const vb = hasOwn(b, k) ? b[k] : MISSING;
    const kidPath = withKey(path, k, arrow);
    if (ctx.ignore.has(k)) {
      const node = { key: k, path: kidPath, status: 'ignored', a: va, b: vb };
      if (va === MISSING || vb === MISSING) node.side = va === MISSING ? 'b' : 'a';
      return node;
    }
    return diffAt(va, vb, k, kidPath, depth + 1, ctx);
  });
}

function arrayKids(a, b, path, depth, ctx, arrow) {
  const field = idField(a, b);
  if (field) {
    const byId = list => new Map(list.map(item => [JSON.stringify(item[field]), item]));
    const mapA = byId(a);
    const mapB = byId(b);
    return mergeKeys([...mapA.keys()], [...mapB.keys()]).map(id => {
      const kidPath = withBracket(path, `${field}=${id}`, arrow);
      return diffAt(mapA.get(id) ?? MISSING, mapB.get(id) ?? MISSING, null, kidPath, depth + 1, ctx);
    });
  }
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => (
    diffAt(i < a.length ? a[i] : MISSING, i < b.length ? b[i] : MISSING, null, withBracket(path, i, arrow), depth + 1, ctx)));
}

export function diffJson(a, b, { ignore = new Set() } = {}) {
  return diffAt(a, b, null, '', 0, { ignore });
}
