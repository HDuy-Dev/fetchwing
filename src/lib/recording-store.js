// Recordings in IndexedDB: `meta` holds one record per recording (keyPath id), `chunks`
// holds { recordingId, chunk } in arrival order (autoIncrement, index recordingId).
import { chunksOf } from './recording-session.js';
import { sanitizeDoc } from './flow-note.js';

const DB_NAME = 'fetchwing-recordings';
const META = 'meta';
const CHUNKS = 'chunks';

export function openRecordingStore(idb = indexedDB) {
  let dbPromise;
  const open = () => dbPromise ||= new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(META, { keyPath: 'id' });
      req.result.createObjectStore(CHUNKS, { autoIncrement: true }).createIndex('recordingId', 'recordingId');
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { dbPromise = null; };
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  // Requests made in fn have their results once the transaction completes.
  const run = async (mode, fn) => {
    const db = await open();
    const tx = db.transaction([META, CHUNKS], mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    fn(tx.objectStore(META), tx.objectStore(CHUNKS));
    await done;
  };
  return {
    create: meta => run('readwrite', m => m.put(meta)),
    append: (id, chunks) => run('readwrite', (_, c) => { for (const chunk of chunks) c.add({ recordingId: id, chunk }); }),
    finish: (id, patch) => run('readwrite', m => {
      const req = m.get(id);
      req.onsuccess = () => { if (req.result) m.put({ ...req.result, ...patch }); };
    }),
    async meta(id) {
      let req;
      await run('readonly', m => { req = m.get(id); });
      return req.result ?? null;
    },
    async list() {
      let req;
      await run('readonly', m => { req = m.getAll(); });
      return req.result.filter(m => !m.partOf).sort((a, b) => b.startedAt - a.startedAt); // partOf: the page recording inside a desktop one
    },
    async load(id) {
      let meta, chunks;
      await run('readonly', (m, c) => { meta = m.get(id); chunks = c.index('recordingId').getAll(id); });
      return meta.result ? { meta: meta.result, chunks: chunks.result.map(r => r.chunk) } : null;
    },
    remove: id => run('readwrite', (m, c) => {
      m.delete(id);
      const keys = c.index('recordingId').getAllKeys(id);
      keys.onsuccess = () => { for (const k of keys.result) c.delete(k); };
    }),
    clear: () => run('readwrite', (m, c) => { m.clear(); c.clear(); }),
  };
}

// Stores a whole recording (an imported file) under a new id, so importing the same file
// twice never mixes chunks. A failed write leaves nothing behind. Returns the new id.
export async function saveRecording(store, rec) {
  if (!rec?.meta || typeof rec.meta !== 'object' || typeof rec.meta.startedAt !== 'number') throw new Error('Not a Fetchwing recording');
  const chunks = chunksOf(rec);
  const id = crypto.randomUUID();
  try {
    const { kind, tab, partOf, ...meta } = rec.meta; // a crafted file must not become a video recording or point at another one
    if (meta.docs !== undefined) meta.docs = sanitizeDoc(meta.docs);
    await store.create({ ...meta, id, folder: null }); // folders are local to each device
    await store.append(id, chunks);
  } catch (err) {
    await store.remove(id).catch(() => {});
    throw err;
  }
  return id;
}
