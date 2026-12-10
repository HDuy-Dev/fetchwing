// Local copies of flow screenshots in IndexedDB. Record: { id, blob, type, width, height, createdAt, uploaded, driveFileId?, account?, orphanedAt? }.
const DB_NAME = 'fetchwing-images';
const STORE = 'images';

const wrap = req => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export function openImageStore(idb = indexedDB) {
  let dbPromise;
  const open = () => dbPromise ||= new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { dbPromise = null; };
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  const run = async (mode, fn) => {
    const db = await open();
    const tx = db.transaction(STORE, mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    done.catch(() => {});
    const result = await wrap(fn(tx.objectStore(STORE)));
    await done;
    return result;
  };
  return {
    get: id => run('readonly', s => s.get(id)),
    put: record => run('readwrite', s => s.put(record)).then(() => {}),
    remove: id => run('readwrite', s => s.delete(id)).then(() => {}),
    all: () => run('readonly', s => s.getAll()),
  };
}
