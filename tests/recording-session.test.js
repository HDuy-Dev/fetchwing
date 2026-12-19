import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scriptRegistrations, startAllowed, nextSession, isRecordingSender, chunksOf, chunkTarget, chunkReply, endedRecord, MAX_RECORDING_BYTES, TAIL_GRACE_MS } from '../src/lib/recording-session.js';
import { packRecording } from '../src/lib/recording.js';

const session = { id: 'r1', tabId: 7, origins: ['https://a.test'], startedAt: 100, bytes: 0, stopReason: null };
const byId = regs => Object.fromEntries(regs.map(r => [r.id, r]));

test('no session: only mock sites get bridge and main', () => {
  const regs = byId(scriptRegistrations(['https://m.test'], null));
  assert.deepEqual(Object.keys(regs).sort(), ['fw-bridge', 'fw-main']);
  assert.deepEqual(regs['fw-bridge'].matches, ['https://m.test/*']);
  assert.deepEqual(regs['fw-main'].matches, ['https://m.test/*']);
  assert.equal(regs['fw-main'].world, 'MAIN');
  assert.deepEqual(scriptRegistrations([], null), []);
});

test('recording adds its origins to bridge/main and registers fw-rec for them only', () => {
  const regs = byId(scriptRegistrations(['https://m.test', 'https://a.test'], session));
  assert.deepEqual(regs['fw-main'].matches, ['https://m.test/*', 'https://a.test/*']);
  assert.equal(regs['fw-main'].allFrames, true);
  // fw-rec carries the bridge for recording origins, so the two registrations never overlap
  assert.deepEqual(regs['fw-bridge'].matches, ['https://m.test/*']);
  assert.deepEqual(regs['fw-rec'].matches, ['https://a.test/*']);
  assert.equal(regs['fw-rec'].runAt, 'document_start');
  // Nothing is registered permanently.
  assert.equal(regs['fw-rec'].persistAcrossSessions, false);
});

test('fw-rec loads recorder.js, then mock-bridge.js, then rec-bar.js, in every frame', () => {
  const regs = byId(scriptRegistrations([], session));
  assert.equal(regs['fw-bridge'], undefined);
  // Order within one js array is guaranteed; the recorder must listen before the bridge forwards items,
  // and the bar comes last so it hears the bridge's answer.
  assert.deepEqual(regs['fw-rec'].js, ['src/content/recorder.js', 'src/content/mock-bridge.js', 'src/content/rec-bar.js']);
  // The bridge must still reach iframes; recorder.js itself only acts in the top frame.
  assert.equal(regs['fw-rec'].allFrames, true);
});

test('fw-rec ends with rec-bar.js, after recorder.js', () => {
  const { js } = byId(scriptRegistrations([], { origins: ['https://a.com'] }))['fw-rec'];
  assert.equal(js.at(-1), 'src/content/rec-bar.js');
  assert.ok(js.indexOf('src/content/recorder.js') > -1 && js.indexOf('src/content/recorder.js') < js.length - 1);
});

test('chunks add up bytes; crossing MAX_RECORDING_BYTES stops with size', () => {
  const chunks = [{ kind: 'console', entry: { at: 1, level: 'log', text: 'x' } }];
  const a = nextSession(session, { type: 'chunks', chunks, size: 10 });
  assert.equal(a.session.bytes, 10);
  assert.deepEqual(a.chunks, chunks);
  assert.equal(a.stop, null);
  const b = nextSession({ ...session, bytes: MAX_RECORDING_BYTES - 5 }, { type: 'chunks', chunks, size: 10 });
  assert.equal(b.stop, 'size');
  assert.equal(b.session.stopReason, 'size');
  assert.deepEqual(b.chunks, []);
  assert.equal(MAX_RECORDING_BYTES, 200 * 1024 * 1024);
});

test('navigating to an origin without access adds a gap chunk', () => {
  const r = nextSession(session, { type: 'navigated', url: 'https://b.test/page', at: 500 });
  assert.deepEqual(r.chunks, [{ kind: 'gap', gap: { at: 500, url: 'https://b.test/page' } }]);
  assert.equal(r.stop, null);
});

test('navigating within recorded origins adds nothing', () => {
  const r = nextSession(session, { type: 'navigated', url: 'https://a.test/other', at: 500 });
  assert.deepEqual(r.chunks, []);
  assert.deepEqual(r.session, session);
});

test('addOrigin lets later pages of that origin record', () => {
  const { session: s } = nextSession(session, { type: 'addOrigin', origin: 'https://b.test' });
  assert.deepEqual(s.origins, ['https://a.test', 'https://b.test']);
  assert.deepEqual(nextSession(s, { type: 'addOrigin', origin: 'https://b.test' }).session.origins, s.origins);
  assert.deepEqual(nextSession(s, { type: 'navigated', url: 'https://b.test/x', at: 1 }).chunks, []);
  assert.deepEqual(byId(scriptRegistrations([], s))['fw-rec'].matches, ['https://a.test/*', 'https://b.test/*']);
});

test('tab closed stops with tab-closed', () => {
  const r = nextSession(session, { type: 'tabClosed' });
  assert.equal(r.stop, 'tab-closed');
  assert.equal(r.session.stopReason, 'tab-closed');
});

test('session survives a restart: nextSession is pure on the stored session', () => {
  const stored = JSON.parse(JSON.stringify(session));
  const event = { type: 'navigated', url: 'https://b.test/', at: 9 };
  assert.deepEqual(nextSession(stored, event), nextSession(session, event));
  assert.deepEqual(stored, session);
});

test('only the recording tab top frame on a recorded origin counts as the recorder', () => {
  const top = { tab: { id: 7 }, frameId: 0, url: 'https://a.test/x' };
  assert.equal(isRecordingSender(session, top), true);
  assert.equal(isRecordingSender(null, top), false);
  assert.equal(isRecordingSender(session, { ...top, frameId: 3 }), false);
  assert.equal(isRecordingSender(session, { ...top, tab: { id: 8 } }), false);
  assert.equal(isRecordingSender(session, { ...top, url: 'https://b.test/' }), false);
  assert.equal(isRecordingSender(session, { frameId: 0, url: 'https://a.test/' }), false);
});

test('chunksOf turns a packed recording back into chunks', () => {
  const chunks = [
    { kind: 'rrweb', events: [{ timestamp: 1 }, { timestamp: 2 }] },
    { kind: 'request', request: { at: 3, requestHeaders: [['a', '1']], responseHeaders: [] } },
    { kind: 'console', entry: { at: 4 } },
    { kind: 'storage', snapshot: { at: 5 } },
    { kind: 'gap', gap: { at: 6, url: 'u' } },
    { kind: 'segment', segment: { at: 7 } },
  ];
  const rec = packRecording({ id: 'r1' }, chunks);
  assert.deepEqual(packRecording({ id: 'r1' }, chunksOf(rec)), rec);
  assert.deepEqual(chunksOf({}), [{ kind: 'rrweb', events: [] }]);
});

test('chunksOf rejects malformed imported items instead of failing later', () => {
  for (const bad of [{ events: [null] }, { events: [{ timestamp: 'x' }] }, { requests: [null] }, { requests: [{ at: 'no' }] }, { console: [{}] }]) {
    assert.throws(() => chunksOf(bad), /Not a Fetchwing recording/);
  }
  const chunks = chunksOf({ events: [{ timestamp: 1 }], requests: [{ at: 2, requestHeaders: 'x' }] });
  assert.deepEqual(chunks[1], { kind: 'request', request: { at: 2, requestHeaders: [], responseHeaders: [] } }, 'headers become lists');
  assert.doesNotThrow(() => packRecording({ id: 'x' }, chunks));
});

test('endedRecord keeps what the tail check and the popup need', () => {
  assert.deepEqual(endedRecord(session, 'size', 900), { id: 'r1', tabId: 7, origins: ['https://a.test'], stopReason: 'size', at: 900 });
});

test('chunkTarget: live only for the running id from the recording sender', () => {
  const top = { tab: { id: 7 }, frameId: 0, url: 'https://a.test/x' };
  assert.equal(chunkTarget(session, null, 'r1', top, 0), 'live');
  assert.equal(chunkTarget(session, null, 'old', top, 0), null, 'an old page flush stays out of a new recording');
  assert.equal(chunkTarget(session, null, undefined, top, 0), null);
  assert.equal(chunkTarget(session, null, 'r1', { ...top, frameId: 1 }, 0), null);
});

test('chunkTarget: tail of the ended recording within the grace window only', () => {
  const top = { tab: { id: 7 }, frameId: 0, url: 'https://a.test/x' };
  const ended = endedRecord(session, null, 1000);
  assert.equal(TAIL_GRACE_MS, 3000);
  assert.equal(chunkTarget(null, ended, 'r1', top, 1000 + 2999), 'tail');
  assert.equal(chunkTarget(null, ended, 'r1', top, 1000 + 3000), null);
  assert.equal(chunkTarget(null, ended, 'r2', top, 1001), null);
  assert.equal(chunkTarget(null, ended, 'r1', { ...top, tab: { id: 8 } }, 1001), null);
  const next = { ...session, id: 'r2' };
  assert.equal(chunkTarget(next, ended, 'r1', top, 1001), 'tail', 'a quick restart still keeps the old tail in the old recording');
  assert.equal(chunkTarget(null, endedRecord(session, 'size', 1000), 'r1', top, 1001), null, 'size is a hard stop');
});

test('chunkReply: the tail keeps the recorder going; outside the window it stops', () => {
  assert.deepEqual(chunkReply('tail'), { ok: true }, 'a request finishing 1-3 s after Stop still lands');
  assert.deepEqual(chunkReply('live'), { ok: true });
  assert.deepEqual(chunkReply('live', true), { stop: true }, 'size cap reached');
  assert.deepEqual(chunkReply(null), { stop: true });
});

test('startAllowed: a page may only start its own tab, from the top frame, for its own origin', () => {
  const page = { tab: { id: 7, url: 'https://a.test/x' }, frameId: 0, url: 'https://a.test/x' };
  const msg = { tabId: 7, url: 'https://a.test/x' };
  assert.deepEqual(startAllowed(page, msg), { ok: true, url: 'https://a.test/x' });
  assert.equal(startAllowed(page, { ...msg, tabId: 8 }).ok, false);
  assert.equal(startAllowed({ ...page, frameId: 2 }, msg).ok, false);
  assert.equal(startAllowed(page, { ...msg, url: 'https://evil.test/' }).ok, false);
});

test('startAllowed: the popup and extension pages keep msg.url', () => {
  const msg = { tabId: 7, url: 'https://a.test/x' };
  assert.deepEqual(startAllowed({ id: 'ext', url: 'chrome-extension://abc/src/popup/popup.html' }, msg), { ok: true, url: msg.url });
  const viewer = { tab: { id: 3, url: 'chrome-extension://abc/src/recordings/viewer.html' }, frameId: 0, url: 'chrome-extension://abc/src/recordings/viewer.html' };
  assert.deepEqual(startAllowed(viewer, msg), { ok: true, url: msg.url });
});
