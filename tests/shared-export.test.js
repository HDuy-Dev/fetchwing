import test from 'node:test';
import assert from 'node:assert/strict';
import { buildShared, assembleHtml, MARKER } from '../src/lib/shared-export.js';
import { decodeShared } from '../src/share/decode.js';
import { readFileSync } from 'node:fs';
import { openRecordingStore } from '../src/share/memory-store.js';

const request = { id: 'r1', at: 5, method: 'GET', url: 'https://x.test/a', requestHeaders: [['Authorization', 'Bearer s3cret'], ['Accept', 'a/b']], responseHeaders: [['Set-Cookie', 'sid=1'], ['Content-Type', 'text/plain']] };
const page = {
  meta: { id: 'tab1', name: 'Page', startedAt: 1, partOf: 'vid1' },
  chunks: [
    { kind: 'rrweb', events: [{ type: 4, timestamp: 1, data: { href: '</script><b>' } }] },
    { kind: 'request', request },
    { kind: 'storage', snapshot: { at: 6, cookies: [['sid', '1']], localStorage: { a: '1' } } },
    { kind: 'console', entry: { at: 7, level: 'log', text: 'hi' } },
  ],
};
const video = {
  meta: { id: 'vid1', name: 'Desktop', kind: 'video', startedAt: 1, tab: 'tab1' },
  chunks: [{ kind: 'video', blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'video/webm' }) }, { kind: 'video', blob: new Blob([new Uint8Array([5, 6])], { type: 'video/webm' }) }],
};

// A page as the browser would hand it to decodeShared: the script bodies by id.
function pageOf(html) {
  const grab = id => html.match(new RegExp(`<script[^>]*id="${id}"[^>]*>([\\s\\S]*?)</script>`))?.[1];
  return { getElementById: id => (grab(id) === undefined ? null : { textContent: grab(id) }) };
}
const build = async (opts) => assembleHtml(`<html>${MARKER}</html>`, buildShared(video, page, opts));

test('the video and its linked page survive the round trip', async () => {
  const html = await (await build()).text();
  const shared = decodeShared(pageOf(html));
  assert.equal(shared.id, 'vid1');
  const [v, p] = shared.recordings;
  const blob = v.chunks.find(c => c.kind === 'video').blob;
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3, 4, 5, 6]);
  assert.equal(blob.type, 'video/webm');
  assert.equal(p.meta.partOf, 'vid1');
  assert.equal(p.chunks.find(c => c.kind === 'console').entry.text, 'hi');
});

test('page text can never close the script it sits in', async () => {
  const html = await (await build()).text();
  assert.equal(html.split('</script>').length - 1, 2); // the two we wrote: data and video
  assert.equal(decodeShared(pageOf(html)).recordings[1].chunks[0].events[0].data.href, '</script><b>');
});

test('secret headers and cookies are blanked unless asked to keep them', async () => {
  const kept = decodeShared(pageOf(await (await build({ blankSecrets: false })).text())).recordings[1];
  assert.equal(kept.chunks[1].request.requestHeaders[0][1], 'Bearer s3cret');
  const blank = decodeShared(pageOf(await (await build({ blankSecrets: true })).text())).recordings[1];
  assert.deepEqual(blank.chunks[1].request.requestHeaders, [['Authorization', ''], ['Accept', 'a/b']]);
  assert.deepEqual(blank.chunks[1].request.responseHeaders, [['Set-Cookie', ''], ['Content-Type', 'text/plain']]);
  assert.deepEqual(blank.chunks[2].snapshot.cookies, []);
  assert.equal(blank.chunks[2].snapshot.localStorage.a, '1');
});

test('a recording with no video and no linked page has no video block', async () => {
  const html = await assembleHtml(`${MARKER}`, buildShared(page, null));
  const text = await html.text();
  assert.ok(!text.includes('fw-video'));
  assert.equal(decodeShared(pageOf(text)).recordings.length, 1);
});

test('a template without the marker is refused', async () => {
  await assert.rejects(assembleHtml('<html></html>', buildShared(page, null)), /template/);
});

test('the standalone store lists only the recording itself and reads nothing it cannot find', async () => {
  const store = openRecordingStore({ recordings: [video, page] });
  assert.deepEqual((await store.list()).map(m => m.id), ['vid1']);
  assert.equal((await store.load('tab1')).meta.id, 'tab1');
  assert.equal(await store.load('nope'), null);
  await assert.rejects(store.remove('vid1'), /read-only/);
});

test('the generated player has its data marker exactly once and loads no code from elsewhere', () => {
  const html = readFileSync(new URL('../src/vendor/shared-player.html', import.meta.url), 'utf8');
  assert.equal(html.split(MARKER).length - 1, 1);
  assert.ok(!/<script[^>]+src=/.test(html), 'no external script');
  assert.ok(!/<link[^>]+href=/.test(html), 'no external stylesheet');
});

test('docs of the recording travel in the page, still safe when they hold markup', async () => {
  const docs = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '</script><b>note' }] }] };
  const text = await (await assembleHtml(MARKER, buildShared({ ...video, meta: { ...video.meta, docs } }, page))).text();
  assert.equal(text.split('</script>').length - 1, 2);
  assert.deepEqual(decodeShared(pageOf(text)).recordings[0].meta.docs, docs);
});
