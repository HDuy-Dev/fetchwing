import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoMeta, createMixer, pickMimeType, createSizeGuard, finishPatch, videoTotal } from '../src/lib/video-recording.js';
import { packRecording } from '../src/lib/recording.js';
import { chunksOf } from '../src/lib/recording-session.js';

test('videoMeta describes a desktop recording', () => {
  assert.deepEqual(videoMeta({ id: 'a', startedAt: 5, name: 'Screen' }), { id: 'a', name: 'Screen', startedAt: 5, endedAt: null, kind: 'video', origin: 'Desktop', folder: null, stopReason: null });
});

test('pickMimeType takes the first supported type, or null', () => {
  assert.equal(pickMimeType(t => t === 'video/webm'), 'video/webm');
  assert.equal(pickMimeType(t => t.includes('vp8') || t === 'video/webm'), 'video/webm;codecs=vp8,opus');
  assert.equal(pickMimeType(() => false), null);
});

test('createSizeGuard rejects once the total passes the max', () => {
  const g = createSizeGuard(10);
  assert.equal(g.add(6), true);
  assert.equal(g.add(6), false);
});

test('finishPatch discards an empty capture', () => {
  assert.equal(finishPatch(0, 5000, 0, 'user'), null);
  assert.deepEqual(finishPatch(0, 5000, 1, 'closed'), { endedAt: 5000, stopReason: 'closed' });
});

test('packRecording passes video chunks through in order and ignores them elsewhere', () => {
  const a = new Blob(['a']), b = new Blob(['b']);
  const rec = packRecording({ id: 'v', kind: 'video' }, [{ kind: 'video', blob: a }, { kind: 'video', blob: b }]);
  assert.deepEqual(rec.videoChunks, [a, b]);
  assert.deepEqual([rec.events, rec.requests, rec.console, rec.storage, rec.gaps, rec.segments], [[], [], [], [], [], []]);
  assert.equal(chunksOf(rec).some(c => c.kind === 'video'), false);
});

test('packRecording of a meta without kind still returns a normal tab recording', () => {
  const rec = packRecording({ id: 'old' }, [{ kind: 'console', entry: { at: 1 } }]);
  assert.deepEqual(rec.console, [{ at: 1 }]);
  assert.deepEqual(rec.videoChunks, []);
  assert.equal(rec.meta.kind, undefined);
});

test('videoTotal uses a finite duration, else the recorded span, else 0', () => {
  assert.equal(videoTotal(12.5, { startedAt: 0, endedAt: 99 }), 12500);
  assert.equal(videoTotal(Infinity, { startedAt: 1000, endedAt: 4000 }), 3000);
  assert.equal(videoTotal(NaN, { startedAt: 1000, endedAt: null }), 0);
  assert.equal(videoTotal(0, { startedAt: 1000, endedAt: 1500 }), 500);
});

test('createMixer always gives one audio track, and the microphone can come and go', () => {
  const streamOf = (video, audio) => ({ getVideoTracks: () => video, getAudioTracks: () => audio });
  const live = new Set();
  let closed = 0;
  class AudioContext {
    createMediaStreamDestination() { return { stream: streamOf([], ['mix']) }; }
    createMediaStreamSource(s) { return { connect: () => live.add(s), disconnect: () => live.delete(s) }; }
    close() { closed++; }
  }
  class MediaStream { constructor(tracks) { this.tracks = tracks; } }
  const env = { AudioContext, MediaStream };
  const loud = streamOf(['v'], ['tab']), silent = streamOf(['v'], []), mic = streamOf([], ['mic']), mic2 = streamOf([], ['mic2']);

  const mix = createMixer(loud, env);
  assert.deepEqual(mix.stream.tracks, ['v', 'mix']);
  assert.deepEqual([...live], [loud]);
  mix.setMic(mic);
  assert.deepEqual([...live], [loud, mic]);
  mix.setMic(mic2);
  assert.deepEqual([...live], [loud, mic2]);
  mix.setMic(null);
  mix.setMic(null);
  assert.deepEqual([...live], [loud]);
  mix.close();
  assert.equal(closed, 1);

  // A share without sound has no audio track, which createMediaStreamSource rejects.
  live.clear();
  assert.deepEqual(createMixer(silent, env).stream.tracks, ['v', 'mix']);
  assert.equal(live.size, 0);
});
