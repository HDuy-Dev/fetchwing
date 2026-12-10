// Keeps flow screenshots in step between the local image store and Drive.
// Order per run: orphan marking, upload, download, cleanup. Per-image Drive failures are skipped and retried next run.
import { referencedImageIds, IMAGE_GRACE_MS } from './flow-image.js';
import { FileMissing } from './drive-store.js';

export function createImageSync({ store, drive, now, measure = async () => ({ width: null, height: null }) }) {
  const olderThanGrace = t => t === undefined || t === null || now() - t > IMAGE_GRACE_MS;

  async function markOrphans(referenced) {
    for (const rec of await store.all()) {
      if (referenced.has(rec.id)) {
        if (rec.orphanedAt != null) {
          const cur = await store.get(rec.id);
          if (cur) {
            const { orphanedAt, ...rest } = cur;
            await store.put(rest);
          }
        }
      } else if (rec.orphanedAt == null) {
        const cur = await store.get(rec.id);
        if (cur) await store.put({ ...cur, orphanedAt: now() });
      }
    }
  }

  async function upload(referenced, email) {
    for (const rec of await store.all()) {
      if (!referenced.has(rec.id)) continue;
      if (rec.uploaded && !(rec.account && rec.account !== email)) continue;
      try {
        const driveFileId = await drive.uploadImage({ imageId: rec.id, blob: rec.blob, type: rec.type });
        const cur = await store.get(rec.id);
        if (cur) await store.put({ ...cur, uploaded: true, driveFileId, account: email });
      } catch { /* retried next run */ }
    }
  }

  async function download(referenced, email) {
    const have = new Set((await store.all()).map(r => r.id));
    const missing = [...referenced].filter(id => !have.has(id));
    const downloaded = [];
    if (!missing.length) return downloaded;
    let listing;
    try { listing = await drive.listImages(); } catch { return downloaded; }
    const fileOf = new Map();
    for (const f of listing || []) if (f && f.imageId && !fileOf.has(f.imageId)) fileOf.set(f.imageId, f.fileId);
    for (const id of missing) {
      const driveFileId = fileOf.get(id);
      if (!driveFileId) continue;
      try {
        const blob = await drive.downloadImage(driveFileId);
        const { width, height } = await measure(blob);
        if (await store.get(id)) continue;
        await store.put({ id, blob, type: blob.type, width, height, createdAt: now(), uploaded: true, driveFileId, account: email });
        downloaded.push(id);
      } catch { /* retried next run */ }
    }
    return downloaded;
  }

  async function cleanup(referenced, email) {
    for (const rec of await store.all()) {
      if (referenced.has(rec.id) || rec.orphanedAt == null) continue;
      if (!olderThanGrace(rec.orphanedAt) || !olderThanGrace(rec.createdAt)) continue;
      if (email && rec.driveFileId && rec.account === email) {
        try { await drive.trashFile(rec.driveFileId); } catch (e) { if (!(e instanceof FileMissing)) continue; }
      }
      await store.remove(rec.id);
    }
  }

  async function run({ email, workspace }) {
    const flows = workspace?.flows;
    if (!flows || typeof flows !== 'object') return { downloaded: [] };
    const referenced = referencedImageIds(workspace);
    await markOrphans(referenced);
    let downloaded = [];
    if (email) {
      await upload(referenced, email);
      downloaded = await download(referenced, email);
    }
    await cleanup(referenced, email);
    return { downloaded };
  }

  return { run };
}
