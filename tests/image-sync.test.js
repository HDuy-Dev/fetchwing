import test from 'node:test';
import assert from 'node:assert/strict';
import { createImageSync } from '../src/lib/image-sync.js';
import { FileMissing } from '../src/lib/drive-store.js';
import { IMAGE_GRACE_MS } from '../src/lib/flow-image.js';

const DAY = 86400000;
const T0 = 1_800_000_000_000;

function memStore(records = []) {
  const m = new Map(records.map(r => [r.id, r]));
  return {
    m,
    get: async id => m.get(id),
    put: async r => { m.set(r.id, r); },
    remove: async id => { m.delete(id); },
    all: async () => [...m.values()],
  };
}

function fakeDrive({ files = [], failUpload = [] } = {}) {
  const calls = [];
  return {
    calls,
    listImages: async () => { calls.push(['list']); return files; },
    uploadImage: async ({ imageId }) => {
      calls.push(['upload', imageId]);
      if (failUpload.includes(imageId)) throw new Error('boom');
      return 'file-' + imageId;
    },
    downloadImage: async fileId => { calls.push(['download', fileId]); return { fake: fileId }; },
    trashFile: async fileId => { calls.push(['trash', fileId]); },
  };
}

const ws = (...ids) => ({ flows: { f1: { images: ids.map(id => ({ id })) } } });
const rec = (id, extra = {}) => ({ id, blob: { b: id }, type: 'image/jpeg', width: 1, height: 1, createdAt: T0 - 30 * DAY, uploaded: false, ...extra });

test('uploads a referenced unuploaded record once and stores driveFileId and account', async () => {
  const store = memStore([rec('a')]);
  const drive = fakeDrive();
  const sync = createImageSync({ store, drive, now: () => T0 });
  await sync.run({ email: 'me@x.com', workspace: ws('a') });
  await sync.run({ email: 'me@x.com', workspace: ws('a') });
  assert.deepEqual(drive.calls.filter(c => c[0] === 'upload'), [['upload', 'a']]);
  const r = store.m.get('a');
  assert.equal(r.uploaded, true);
  assert.equal(r.driveFileId, 'file-a');
  assert.equal(r.account, 'me@x.com');
});

test('re-uploads a referenced record uploaded under another account', async () => {
  const store = memStore([rec('a', { uploaded: true, driveFileId: 'old', account: 'old@x.com' })]);
  const drive = fakeDrive();
  await createImageSync({ store, drive, now: () => T0 }).run({ email: 'new@x.com', workspace: ws('a') });
  assert.deepEqual(drive.calls, [['upload', 'a']]);
  assert.equal(store.m.get('a').driveFileId, 'file-a');
  assert.equal(store.m.get('a').account, 'new@x.com');
});

test('downloads a referenced id missing locally that the listing has', async () => {
  const store = memStore();
  const drive = fakeDrive({ files: [{ fileId: 'F1', imageId: 'a' }, { fileId: 'F2' }, { fileId: 'F3', imageId: 'zzz' }] });
  const sync = createImageSync({ store, drive, now: () => T0, measure: async () => ({ width: 10, height: 20 }) });
  const out = await sync.run({ email: 'me@x.com', workspace: ws('a', 'missing') });
  assert.deepEqual(out.downloaded, ['a']);
  assert.deepEqual(drive.calls.filter(c => c[0] === 'download'), [['download', 'F1']]);
  const r = store.m.get('a');
  assert.deepEqual(r.blob, { fake: 'F1' });
  assert.equal(r.uploaded, true);
  assert.equal(r.driveFileId, 'F1');
  assert.equal(r.account, 'me@x.com');
  assert.equal(r.createdAt, T0);
  assert.equal(r.width, 10);
  assert.equal(r.height, 20);
  assert.equal(store.m.has('missing'), false);
});

test('does not list Drive when nothing is missing locally', async () => {
  const store = memStore([rec('a', { uploaded: true, driveFileId: 'F', account: 'me@x.com' })]);
  const drive = fakeDrive();
  await createImageSync({ store, drive, now: () => T0 }).run({ email: 'me@x.com', workspace: ws('a') });
  assert.deepEqual(drive.calls, []);
});

test('a listImages failure skips only the download step', async () => {
  const store = memStore([rec('a')]);
  const drive = fakeDrive();
  drive.listImages = async () => { throw new Error('down'); };
  const out = await createImageSync({ store, drive, now: () => T0 }).run({ email: 'me@x.com', workspace: ws('a', 'b') });
  assert.deepEqual(out.downloaded, []);
  assert.equal(store.m.get('a').uploaded, true);
});

test('a signed-out run makes no drive calls but still cleans up locally', async () => {
  const old = T0 - 8 * DAY;
  const store = memStore([
    rec('a'),
    rec('gone', { uploaded: true, driveFileId: 'F', account: 'me@x.com', orphanedAt: old }),
  ]);
  const drive = fakeDrive();
  const out = await createImageSync({ store, drive, now: () => T0 }).run({ email: null, workspace: ws('a', 'missing') });
  assert.deepEqual(drive.calls, []);
  assert.deepEqual(out.downloaded, []);
  assert.equal(store.m.has('gone'), false);
  assert.equal(store.m.get('a').uploaded, false);
});

test('an unreferenced record gets orphanedAt, and referencing it again clears it', async () => {
  const store = memStore([rec('a', { uploaded: true, driveFileId: 'F', account: 'me@x.com' })]);
  const drive = fakeDrive();
  const sync = createImageSync({ store, drive, now: () => T0 });
  await sync.run({ email: 'me@x.com', workspace: ws() });
  assert.equal(store.m.get('a').orphanedAt, T0);
  await sync.run({ email: 'me@x.com', workspace: ws('a') });
  assert.equal('orphanedAt' in store.m.get('a'), false);
});

test('an orphan older than the grace period is trashed in Drive and removed; younger is untouched', async () => {
  const mk = () => memStore([rec('a', { uploaded: true, driveFileId: 'F', account: 'me@x.com', orphanedAt: T0 - 8 * DAY })]);
  let store = mk(); let drive = fakeDrive();
  await createImageSync({ store, drive, now: () => T0 }).run({ email: 'me@x.com', workspace: ws() });
  assert.deepEqual(drive.calls, [['trash', 'F']]);
  assert.equal(store.m.has('a'), false);

  store = memStore([rec('a', { uploaded: true, driveFileId: 'F', account: 'me@x.com', orphanedAt: T0 - 6 * DAY })]);
  drive = fakeDrive();
  await createImageSync({ store, drive, now: () => T0 }).run({ email: 'me@x.com', workspace: ws() });
  assert.deepEqual(drive.calls, []);
  assert.equal(store.m.has('a'), true);
  assert.equal(IMAGE_GRACE_MS, 7 * DAY);
});

test('a record created an hour ago is never removed, even with an old orphanedAt', async () => {
  const store = memStore([rec('a', { uploaded: true, driveFileId: 'F', account: 'me@x.com', createdAt: T0 - 3600000, orphanedAt: T0 - 30 * DAY })]);
  const drive = fakeDrive();
  await createImageSync({ store, drive, now: () => T0 }).run({ email: 'me@x.com', workspace: ws() });
  assert.deepEqual(drive.calls, []);
  assert.equal(store.m.has('a'), true);
});

test('a record missing createdAt counts as old enough', async () => {
  const r = rec('a', { orphanedAt: T0 - 8 * DAY });
  delete r.createdAt;
  const store = memStore([r]);
  await createImageSync({ store, drive: fakeDrive(), now: () => T0 }).run({ email: null, workspace: ws() });
  assert.equal(store.m.has('a'), false);
});

test('an orphan from another account is removed locally with no trashFile call', async () => {
  const store = memStore([rec('a', { uploaded: true, driveFileId: 'F', account: 'old@x.com', orphanedAt: T0 - 8 * DAY })]);
  const drive = fakeDrive();
  await createImageSync({ store, drive, now: () => T0 }).run({ email: 'new@x.com', workspace: ws() });
  assert.equal(drive.calls.some(c => c[0] === 'trash'), false);
  assert.equal(store.m.has('a'), false);
});

test('a failed trash keeps the record for the next run', async () => {
  const store = memStore([rec('a', { uploaded: true, driveFileId: 'F', account: 'me@x.com', orphanedAt: T0 - 8 * DAY })]);
  const drive = fakeDrive();
  drive.trashFile = async () => { throw new Error('nope'); };
  await createImageSync({ store, drive, now: () => T0 }).run({ email: 'me@x.com', workspace: ws() });
  assert.equal(store.m.has('a'), true);
});

test('an upload failure for one image does not stop the others', async () => {
  const store = memStore([rec('a'), rec('b')]);
  const drive = fakeDrive({ failUpload: ['a'] });
  await createImageSync({ store, drive, now: () => T0 }).run({ email: 'me@x.com', workspace: ws('a', 'b') });
  assert.equal(store.m.get('a').uploaded, false);
  assert.equal(store.m.get('b').uploaded, true);
});

test('a null orphanedAt means not orphaned and is marked, not deleted', async () => {
  const store = memStore([rec('a', { orphanedAt: null })]);
  await createImageSync({ store, drive: fakeDrive(), now: () => T0 }).run({ email: null, workspace: ws() });
  assert.equal(store.m.get('a').orphanedAt, T0);
});

test('a workspace without flows leaves records untouched', async () => {
  const store = memStore([rec('a', { orphanedAt: T0 - 30 * DAY })]);
  const drive = fakeDrive();
  const out = await createImageSync({ store, drive, now: () => T0 }).run({ email: 'me@x.com', workspace: undefined });
  assert.deepEqual(out, { downloaded: [] });
  assert.deepEqual(drive.calls, []);
  assert.equal(store.m.get('a').orphanedAt, T0 - 30 * DAY);
});

test('marking orphans does not overwrite a record changed since the snapshot', async () => {
  const store = memStore([rec('a')]);
  const realAll = store.all;
  store.all = async () => { const snap = await realAll(); store.m.set('a', { ...store.m.get('a'), uploaded: true, driveFileId: 'F' }); return snap; };
  await createImageSync({ store, drive: fakeDrive(), now: () => T0 }).run({ email: null, workspace: ws() });
  assert.equal(store.m.get('a').driveFileId, 'F');
  assert.equal(store.m.get('a').orphanedAt, T0);
});

test('a FileMissing from trashFile counts as trashed', async () => {
  const mk = () => memStore([rec('a', { uploaded: true, driveFileId: 'F', account: 'me@x.com', orphanedAt: T0 - 8 * DAY })]);
  const store = mk();
  const drive = fakeDrive();
  drive.trashFile = async () => { throw new FileMissing('gone'); };
  await createImageSync({ store, drive, now: () => T0 }).run({ email: 'me@x.com', workspace: ws() });
  assert.equal(store.m.has('a'), false);
});
