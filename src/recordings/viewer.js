import { resolveMode } from '../lib/theme.js';
// Same theme as the panel (shared extension origin), else dark.
let savedMode = null;
try { savedMode = JSON.parse(localStorage.getItem('fw.mode')); } catch {}
document.documentElement.dataset.mode = resolveMode(savedMode);

import { Replayer } from '../vendor/rrweb-replay.js';
import { openRecordingStore, saveRecording } from '../lib/recording-store.js';
import { packRecording, encodeRecording, decodeRecording, markers, summarize, describeAgent, fileName } from '../lib/recording.js';
import { el, icon, toast, openDialog, hasFiles, showMenu } from '../panel/ui.js';
import { createInspector } from './inspector.js';
import { createDocsTab } from './docs.js';
import { hasText } from '../panel/rich-text.js';
import { setupLayout } from './layout.js';
import { mountHome } from './home.js';
import { renameDialog, moveDialog, deleteDialog, deleteManyDialog } from './actions.js';
import { createFolderStore } from '../lib/folder-store.js';
import { nextAfterDelete, folderKey, folderList, relativeDate, thumbStyle, sourceLabel } from '../lib/library.js';
import { playerKey } from '../lib/player-keys.js';
import { videoTotal } from '../lib/video-recording.js';
import { buildShared, assembleHtml } from '../lib/shared-export.js';

const SKIP_MS = 10000;
const SPEEDS = [0.5, 1, 1.5, 2, 4];

const $ = id => document.getElementById(id);
const store = openRecordingStore();
const folders = createFolderStore(chrome.storage.local);
const stage = $('stage');
const scrubber = $('scrubber');
const playBtn = $('playBtn');
const player = $('player');

let metas = [];
const picked = new Set(); // ids chosen in the library for a bulk move or delete
let anchor = null; // the last row toggled: shift-click extends from here
let currentId = null;
let rec = null;
let replayer = null;
let video = null; // { el, url } while a desktop (video) recording is open
let driver = null; // play(off), pause(off?), time(), speed(s): the rrweb Replayer or the <video>
let start = 0; // absolute time of replay offset 0 (the first rrweb event)
let total = 0;
let pos = 0; // offset when there is nothing to replay
let size = { width: 0, height: 0 };
let speed = 1;
let playing = false;
let loadToken = 0;
let folderNames = [];
const openGroups = new Set(); // open Library folder groups, by folder key ('' = No folder)
let openedFor = null; // 'id\nfolder key' of the group last opened automatically
const durations = new Map(); // id -> ms, for unfinished recordings once loaded

const layout = setupLayout();
const inspector = createInspector({
  onSeek: (at, play) => { seek(at - start); if (play !== undefined && play !== playing) togglePlay(); },
  onUnfold: layout.openDock,
});
const readOnly = Boolean(globalThis.__fwSharedId); // the standalone player (src/share)
const docs = createDocsTab({ store, readOnly, onText: inspector.markDocs });
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
$('detLogo').append(icon('logo'));
$('homeBtn').append(icon('home'));
$('libBtn').append(icon('library'));
$('toolsBtn').append(icon('code'));
$('searchBtn').append(icon('search'));
$('searchBtn').title = $('searchBtn').ariaLabel = `Search all recordings (${isMac ? '⌘K' : 'Ctrl+K'})`;
$('newBtn').prepend(icon('plus'));
$('seeMore').append(icon('chevronRight'));
$('rwBtn').append(icon('back10'));
$('fwBtn').append(icon('fwd10'));
$('fsBtn').append(icon('fullscreen'));
$('homeBtn').addEventListener('click', () => goHome());
$('seeMore').addEventListener('click', () => goHome());

const clock = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const durationOf = m => (m.endedAt ? m.endedAt - m.startedAt : durations.get(m.id));

// ---------- Library: playlist rows, by folder (or flat when there are no folders) ----------

// Click toggles one row; shift-click takes every visible row between the anchor and this one.
function pickRow(id, range) {
  if (range && anchor && anchor !== id) {
    const ids = [...$('recList').querySelectorAll('.lib-item')].map(n => n.dataset.id);
    const [a, b] = [ids.indexOf(anchor), ids.indexOf(id)].sort((x, y) => x - y);
    if (a >= 0) ids.slice(a, b + 1).forEach(i => picked.add(i));
  } else if (picked.has(id)) picked.delete(id);
  else picked.add(id);
  anchor = id;
  renderList();
  $('recList').querySelector(`.lib-item[data-id="${CSS.escape(id)}"] .lib-check`)?.focus();
}
function clearPicked() { if (!picked.size) return; picked.clear(); anchor = null; renderList(); }
const pickedMetas = () => metas.filter(m => picked.has(m.id));

function row(m) {
  const { hue, initial } = thumbStyle(m.origin);
  const d = durationOf(m);
  const now = m.id === currentId;
  const kebab = el('button', { type: 'button', class: 'lib-kebab', 'aria-label': `Actions for ${m.name}`, title: 'More actions', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
    onclick: () => { const r = kebab.getBoundingClientRect(); recMenu(m, kebab, r.right - 190, r.bottom + 4); } }, icon('dots'));
  const check = el('input', { type: 'checkbox', class: 'cbx lib-check', 'aria-label': `Select ${m.name}`, checked: picked.has(m.id),
    onclick: e => { e.stopPropagation(); pickRow(m.id, e.shiftKey); } });
  const open = el('button', { type: 'button', class: 'lib-row', 'aria-current': String(now), title: m.name,
    // While anything is chosen a click chooses; ⌘/Ctrl/Shift-click always does.
    onclick: e => { if (picked.size || e.metaKey || e.ctrlKey || e.shiftKey) pickRow(m.id, e.shiftKey); else if (!now) select(m.id); },
    oncontextmenu: e => { e.preventDefault(); recMenu(m, kebab, e.clientX, e.clientY); } },
  el('span', { class: 'lib-thumb', style: `--h:${hue}`, 'aria-hidden': 'true' }, m.thumb ? el('img', { src: m.thumb, alt: '' }) : el('span', { class: 'lib-initial' }, initial),
    now ? null : el('span', { class: 'lib-play' }, icon('play')),
    d === undefined ? null : el('span', { class: 'lib-dur' }, clock(d))),
  el('span', { class: 'lib-info' },
    el('b', {}, m.name),
    el('span', {}, `${relativeDate(m.startedAt)} · ${sourceLabel(m)}`),
    now ? el('span', { class: 'lib-now' }, 'Now playing') : null));
  return el('div', { class: `lib-item${picked.has(m.id) ? ' picked' : ''}`, dataset: { id: m.id } }, open, check, kebab);
}

// The actions of one recording of the list; work on any row, not only the open one.
function recMenu(m, kebab, x, y) {
  kebab.setAttribute('aria-expanded', 'true');
  showMenu(x, y, [
    { label: 'Rename', icon: 'edit', action: async () => { if (await renameDialog(m)) await refreshList(); } },
    { label: 'Move to folder…', icon: 'folder', action: async () => { if (await moveDialog(m, folders)) await refreshList(); } },
    { label: 'Download video', icon: 'download', action: async () => {
      if (m.kind === 'video') return exportVideo(m);
      if (m.id !== currentId) await select(m.id); // the replay is re-recorded from the open recording
      return downloadReplayVideo(m);
    } },
    { label: 'Export…', icon: 'share', title: 'A Fetchwing file to import, or a web page anyone can open', action: () => exportDialog(m) },
    'sep',
    { label: 'Delete', icon: 'trash', danger: true, action: () => confirmDelete(m).catch(report) },
  ], () => kebab.setAttribute('aria-expanded', 'false'));
}

function renderList() {
  for (const id of picked) if (!metas.some(m => m.id === id)) picked.delete(id);
  $('bulkBar').hidden = !picked.size;
  $('bulkCount').textContent = `${picked.size} selected`;
  $('recList').classList.toggle('selecting', picked.size > 0);
  const cur = metas.find(m => m.id === currentId);
  const keyOf = m => (m.folder && folderNames.some(n => folderKey(n) === folderKey(m.folder)) ? folderKey(m.folder) : '');
  const groups = [...folderNames.map(n => [folderKey(n), n]), ['', 'No folder']]
    .map(([key, name]) => ({ key, name, list: metas.filter(m => keyOf(m) === key) }))
    .filter(g => g.list.length);
  // A newly opened (or moved) recording opens its own group; the user may close it again.
  if (cur && openedFor !== `${cur.id}\n${keyOf(cur)}`) { openedFor = `${cur.id}\n${keyOf(cur)}`; openGroups.add(keyOf(cur)); }
  const flat = !folderNames.length;
  $('libHint').textContent = flat ? 'newest first' : 'by folder';
  $('recList').replaceChildren(...(flat ? metas.map(row) : groups.map(g => {
    const open = openGroups.has(g.key);
    return el('div', { class: 'lib-group' },
      el('button', { type: 'button', class: 'lib-folder', 'aria-expanded': String(open), 'aria-label': `${g.name}, ${g.list.length} recordings`,
        onclick: () => { if (open) openGroups.delete(g.key); else openGroups.add(g.key); renderList(); } },
      icon('chevronRight'), el('span', { class: 'lib-fname' }, g.name), el('span', { class: 'cnt' }, String(g.list.length))),
      open ? g.list.map(row) : null);
  })));
  $('emptyHint').hidden = metas.length > 0;
}

async function refreshList(preferId) {
  const [list, stored] = await Promise.all([store.list(), folders.list()]);
  metas = list;
  folderNames = folderList(stored, metas);
  if (!metas.length) { history.replaceState(null, '', location.pathname); await route(); return; } // nothing left to show: Home
  renderList();
  const want = metas.some(m => m.id === preferId) ? preferId : metas.some(m => m.id === currentId) ? currentId : metas[0]?.id ?? null;
  if (want !== currentId) await select(want);
  else $('recName').textContent = metas.find(m => m.id === currentId)?.name ?? '';
}

// ---------- header actions on the open recording ----------

$('bulkClear').append(icon('x'));
$('bulkClear').addEventListener('click', clearPicked);
$('bulkMove').addEventListener('click', async () => { if (await moveDialog(pickedMetas(), folders)) { picked.clear(); await refreshList(); } });
$('bulkDel').addEventListener('click', async () => {
  if (await deleteManyDialog(pickedMetas()) !== 'deleted') return;
  picked.clear();
  await refreshList();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && picked.size && !overlayOpen()) clearPicked(); });
$('searchBtn').addEventListener('click', () => searchHome());
$('newBtn').addEventListener('click', () => home.newRecording());

// Deleting the open recording shows the next one (else the previous), or Home when none is left.
async function confirmDelete(m) {
  const next = m.id === currentId ? nextAfterDelete(metas, m.id) : currentId;
  if (await deleteDialog(m) !== 'deleted') return;
  await refreshList(next);
}

// ---------- import / export ----------

const NOT_A_RECORDING = 'Not a Fetchwing recording';

async function importFile(file) {
  let id;
  try {
    id = await saveRecording(store, await decodeRecording(file));
  } catch (err) {
    toast(err?.message === NOT_A_RECORDING ? NOT_A_RECORDING : `Import failed: ${err?.message || err}`);
    return;
  }
  await openDetail(id);
  toast('Recording imported');
}

$('importFile').addEventListener('change', e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) importFile(file);
});

const dropZone = $('dropZone');
document.addEventListener('dragenter', e => { if (hasFiles(e)) dropZone.hidden = false; });
dropZone.addEventListener('dragover', e => e.preventDefault());
dropZone.addEventListener('dragleave', () => { dropZone.hidden = true; });
dropZone.addEventListener('drop', e => {
  e.preventDefault();
  dropZone.hidden = true;
  const file = e.dataTransfer.files[0];
  if (file) importFile(file);
});

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// The video as recorded (.webm); it has no requests or headers to leave out.
async function exportVideo(m) {
  try {
    const found = await store.load(m.id);
    if (!found) throw new Error('Recording not found');
    download(webm(packRecording(found.meta, found.chunks).videoChunks), fileName(found.meta, 'webm'));
  } catch (err) {
    toast(`Export failed: ${err?.message || err}`);
  }
}

// A tab recording is page data, not video: play it once at normal speed and record the stage.
// Chrome asks the user to share this tab, then restrictTo() crops the capture to the replay.
let videoJob = null; // { done(), cancel(msg) } while a video is being made
async function downloadReplayVideo(m) {
  if (videoJob) return toast('A video is already being made');
  if (m.id !== currentId || !replayer || !total) return toast('Open the recording and let it load first');
  if (typeof RestrictionTarget === 'undefined') return toast('This version of Chrome cannot record the replay');
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include' });
  } catch { return toast('Nothing was shared, so no video was made'); }
  const track = stream.getVideoTracks()[0];
  const chunks = [];
  let recorder;
  const wasSpeed = speed;
  const finish = ok => {
    if (!videoJob) return;
    videoJob = null;
    if (playing) togglePlay();
    speed = wasSpeed;
    driver?.speed(wasSpeed);
    player.classList.remove('capturing');
    if (recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach(t => t.stop());
    if (ok) recorder.addEventListener('stop', () => { download(new Blob(chunks, { type: 'video/webm' }), fileName(m, 'webm')); toast('Video saved'); }, { once: true });
  };
  try {
    await track.restrictTo(await RestrictionTarget.fromElement(stage));
    recorder = new MediaRecorder(stream, { mimeType: ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) });
  } catch (err) {
    stream.getTracks().forEach(t => t.stop());
    return toast(`Could not record the replay: ${err?.message || err}`);
  }
  recorder.addEventListener('dataavailable', e => { if (e.data.size) chunks.push(e.data); });
  videoJob = { done: () => setTimeout(() => finish(true), 600) }; // lets the last frame in
  track.addEventListener('ended', () => { if (videoJob) { toast('Sharing stopped, so no video was made'); finish(false); } }, { once: true });
  player.classList.add('capturing');
  toast('Recording the replay as a video. Keep this tab open.', 4000);
  if (playing) togglePlay();
  speed = 1; driver.speed(1);
  seek(0);
  recorder.start(1000);
  togglePlay();
}

const webm = chunks => new Blob(chunks, { type: chunks[0]?.type || 'video/webm' });

// The two ways out of Fetchwing: a .fwrec for another Fetchwing to import, or one .html page anyone can open.
async function saveFwrec(m, blankSecrets) {
  await docs.flush();
  const found = await store.load(m.id);
  if (!found) throw new Error('Recording not found');
  const packed = packRecording(found.meta, found.chunks);
  download(await encodeRecording(packed, { blankSecrets }), fileName(packed.meta));
}

async function saveHtml(m, blankSecrets) {
  await docs.flush();
  const [found, linked, template] = await Promise.all([
    store.load(m.id),
    m.tab ? store.load(m.tab).catch(() => null) : null,
    fetch(chrome.runtime.getURL('src/vendor/shared-player.html')).then(r => r.text()),
  ]);
  if (!found) throw new Error('Recording not found');
  download(await assembleHtml(template, buildShared(found, linked, { blankSecrets })), fileName(m, 'html'));
}

function exportDialog(m) {
  const isVideo = m.kind === 'video'; // a .fwrec is JSON: the video Blobs would become {}
  let format = isVideo ? 'html' : 'fwrec';
  const secrets = el('input', { type: 'checkbox', checked: true });
  const opts = [
    ['fwrec', 'file', 'Fetchwing file', isVideo ? 'Not available for a desktop video' : 'A .fwrec to import into Fetchwing on another computer', isVideo],
    ['html', 'browserTab', 'Web page', 'One .html file anyone can open in a browser, with no extension. A long video makes a big file'],
  ].map(([key, ico, label, text, off]) => el('button', { type: 'button', class: 'nr-opt', 'aria-pressed': String(key === format), disabled: off || null, dataset: { format: key },
    onclick: () => { format = key; for (const b of opts) b.setAttribute('aria-pressed', String(b.dataset.format === format)); } },
  icon(ico), el('b', {}, label), el('span', {}, text)));
  openDialog((box, close) => box.append(
    el('h2', {}, 'Export recording'),
    el('div', { class: 'nr-opts' }, ...opts),
    el('label', { class: 'check' }, secrets, 'Leave out secret headers and cookies'),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn', onclick: close }, 'Cancel'),
      el('button', { type: 'button', class: 'btn-primary', onclick: async e => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Preparing…';
        try {
          await (format === 'html' ? saveHtml : saveFwrec)(m, secrets.checked);
          close();
        } catch (err) {
          toast(`Export failed: ${err?.message || err}`);
          btn.disabled = false;
          btn.textContent = 'Export';
        }
      } }, 'Export'))));
}

// ---------- replay ----------

// The dock's tabs for a recording: DevTools data comes from a page, docs can go with any recording.
function showDock(meta, hasPage) {
  const parts = { devtools: meta?.kind !== 'video' || hasPage, docs: !readOnly || hasText(meta?.docs) };
  inspector.showTabs(parts);
  $('viewer').classList.toggle('no-dock', !parts.devtools && !parts.docs);
}

async function select(id) {
  const token = ++loadToken;
  currentId = id;
  renderList();
  if (id) history.replaceState(null, '', `?id=${encodeURIComponent(id)}`);
  teardown();
  const listed = metas.find(m => m.id === id);
  $('viewer').classList.toggle('is-video', listed?.kind === 'video');
  showDock(listed, Boolean(listed?.tab));
  $('view').hidden = !id;
  if (!id) return;
  $('recName').textContent = metas.find(m => m.id === id)?.name ?? '';
  $('recInfo').textContent = 'Loading…';
  const found = await store.load(id);
  if (token !== loadToken) return;
  if (!found) { toast('Recording not found'); await refreshList(); return; }
  rec = packRecording(found.meta, found.chunks);
  const { meta } = rec;
  const isVideo = meta.kind === 'video';
  $('viewer').classList.toggle('is-video', isVideo);
  const lastEvent = rec.events.at(-1)?.timestamp;
  if (!meta.endedAt && lastEvent) { durations.set(id, lastEvent - meta.startedAt); renderList(); }
  const d = durationOf(meta);
  $('recName').textContent = meta.name;
  $('recInfo').textContent = `${new Date(meta.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · ${d === undefined ? 'Unfinished' : clock(d)}`;
  $('recInfo').title = meta.origin ?? '';
  $('sizeBanner').hidden = meta.stopReason !== 'size';
  // A desktop recording started from a page also holds that page's recording: its requests, console and
  // storage feed DevTools, and share the video's clock (both use wall-clock times).
  const tabFound = isVideo && meta.tab ? await store.load(meta.tab).catch(() => null) : null;
  if (token !== loadToken) return;
  showDock(meta, Boolean(tabFound));
  inspector.setRecording(tabFound ? packRecording(tabFound.meta, tabFound.chunks) : rec);
  docs.open(meta);
  if (isVideo) { setupVideo(); $('recSum').textContent = ''; $('recSum').hidden = true; return; }
  setupReplay();
  drawSummary();
}

function teardown() {
  docs.close();
  setPlaying(false);
  replayer?.destroy();
  replayer = null;
  if (video) { video.el.pause(); URL.revokeObjectURL(video.url); }
  video = null;
  driver = null;
  rec = null;
  stage.textContent = '';
  $('marks').textContent = '';
}

function setupReplay() {
  start = rec.meta.startedAt;
  total = 0;
  pos = 0;
  try {
    if (rec.events.length < 2) throw new Error('Nothing to replay: no page was recorded');
    // pauseAnimation off: frozen CSS animations would leave a fading-in modal invisible while paused or seeking
    replayer = new Replayer(rec.events, { root: stage, mouseTail: { strokeStyle: '#14b8a6', lineWidth: 4, duration: 350 }, pauseAnimation: false, UNSAFE_replayCanvas: false, speed });
    ({ startTime: start, totalTime: total } = replayer.getMetaData());
    replayer.on('resize', dims => { size = dims; fit(); });
    replayer.on('finish', () => { setPlaying(false); tick(total); videoJob?.done(); });
    driver = { play: off => replayer.play(off), pause: off => replayer.pause(off), time: () => replayer.getCurrentTime(), speed: s => replayer.setConfig({ speed: s }) };
  } catch (err) {
    // The lists still work without a replay, from the recording's start.
    replayer?.destroy();
    replayer = null;
    start = rec.meta.startedAt;
    total = 0;
    stage.textContent = '';
    stage.append(el('div', { class: 'pane-hint' }, icon('info'), el('span', {}, err.message || 'This recording cannot be replayed')));
  }
  enableControls(Boolean(replayer));
  drawMarks();
  seek(0);
}

function enableControls(on) {
  for (const b of [playBtn, $('rwBtn'), $('fwBtn'), scrubber]) b.disabled = !on;
  scrubber.max = String(total);
}

// Desktop recordings: one WebM in a <video>, driven by the same controls. No steps or marks.
function setupVideo() {
  start = rec.meta.startedAt;
  total = videoTotal(NaN, rec.meta);
  pos = 0;
  enableControls(false);
  tick(0);
  if (!rec.videoChunks.length) {
    stage.append(el('div', { class: 'pane-hint' }, icon('info'), el('span', {}, 'Nothing to play: no video was recorded')));
    return;
  }
  const url = URL.createObjectURL(webm(rec.videoChunks));
  const v = el('video', { class: 'rec-video', src: url, preload: 'auto' });
  v.playbackRate = speed;
  video = { el: v, url };
  const mine = () => video?.el === v;
  const ready = () => {
    if (!mine()) return;
    total = videoTotal(v.duration, rec.meta);
    enableControls(true);
    tick();
  };
  v.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(v.duration)) return ready();
    // No duration in the file: seeking past the end makes Chrome find it, then back to the start.
    v.addEventListener('durationchange', function found() {
      if (!Number.isFinite(v.duration)) return;
      v.removeEventListener('durationchange', found);
      v.currentTime = 0;
      ready();
    });
    v.currentTime = 1e101;
  }, { once: true });
  v.addEventListener('ended', () => { if (mine()) { setPlaying(false); tick(total); } });
  v.addEventListener('error', () => {
    if (!mine()) return;
    enableControls(false);
    stage.replaceChildren(el('div', { class: 'pane-hint' }, icon('info'), el('span', {}, 'This video cannot be played')));
  });
  const to = off => { if (Math.abs(v.currentTime * 1000 - off) > 50) v.currentTime = off / 1000; };
  driver = {
    play: off => { to(off); v.play().catch(() => {}); }, // rejected when a pause interrupts it: nothing to do
    pause: off => { if (off !== undefined) to(off); v.pause(); },
    time: () => v.currentTime * 1000,
    speed: s => { v.playbackRate = s; },
  };
  stage.append(v);
}

function drawSummary() {
  const { env } = rec.meta;
  const meta0 = rec.meta;
  const sum = summarize(rec);
  const chip = (n, label, at) => el('button', { type: 'button', class: `sum-btn${n ? ' sum-bad' : ''}`, disabled: !n || !replayer, title: n ? 'Jump to the first one' : '',
    onclick: () => seek(at - start) }, `${n} ${label}`);
  const bits = env ? [describeAgent(env.userAgent), env.viewport?.every(Boolean) ? `${env.viewport[0]}×${env.viewport[1]}` : '', env.timeZone, env.language, env.url].filter(Boolean) : [];
  $('recSum').replaceChildren(
    chip(sum.errors, sum.errors === 1 ? 'console error' : 'console errors', sum.firstError),
    chip(sum.failed, sum.failed === 1 ? 'failed request' : 'failed requests', sum.firstFailed),
  );
  $('recSum').hidden = !sum.errors && !sum.failed;
  $('recInfo').title = [meta0.origin, ...bits].filter(Boolean).join('\n');
}

function drawMarks() {
  $('marks').replaceChildren(...(total ? markers(rec) : []).map(m => el('span', {
    class: `mark-${m.kind}`,
    style: `left:${Math.min(100, Math.max(0, ((m.at - start) / total) * 100))}%`,
  })));
}

function fit() {
  if (!replayer || !size.width) return;
  const s = Math.min(stage.clientWidth / size.width, stage.clientHeight / size.height, 1);
  Object.assign(replayer.wrapper.style, {
    transform: `scale(${s})`,
    left: `${Math.max(0, (stage.clientWidth - size.width * s) / 2)}px`,
  });
}
new ResizeObserver(fit).observe(stage);

const current = () => (driver ? Math.min(total, driver.time()) : pos);

function tick(off = current()) {
  scrubber.value = String(off);
  scrubber.style.setProperty('--p', total ? off / total : 0);
  scrubber.setAttribute('aria-valuenow', String(Math.round(off)));
  scrubber.setAttribute('aria-valuetext', `${clock(off)} of ${clock(total)}`);
  $('clock').textContent = `${clock(off)} / ${clock(total)}`;
  // At the end show everything, including what came after the last page event.
  inspector.update(off >= total ? Infinity : start + off);
}

function frame() {
  tick();
  if (playing) requestAnimationFrame(frame);
}

function setPlaying(on) {
  playing = on;
  playBtn.replaceChildren(icon(on ? 'pause' : 'play'));
  playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
  playBtn.title = on ? 'Pause (k)' : 'Play (k)';
  player.classList.toggle('paused', !on);
  if (on) requestAnimationFrame(frame);
}

function seek(offset) {
  const off = Math.min(total, Math.max(0, offset));
  if (driver) { if (playing) driver.play(off); else driver.pause(off); } else pos = off;
  tick();
}

function togglePlay() {
  if (!driver || playBtn.disabled) return;
  if (playing) {
    driver.pause();
    setPlaying(false);
    tick();
    return;
  }
  const off = current() >= total ? 0 : current();
  driver.play(off);
  setPlaying(true);
}

playBtn.addEventListener('click', togglePlay);
$('rwBtn').addEventListener('click', () => seek(current() - SKIP_MS));
$('fwBtn').addEventListener('click', () => seek(current() + SKIP_MS));
scrubber.addEventListener('input', () => seek(Number(scrubber.value)));
// A click on the replay itself plays or pauses, like a video.
stage.addEventListener('click', togglePlay);

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else player.requestFullscreen?.().catch(() => {});
}
$('fsBtn').addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', () => {
  const on = document.fullscreenElement === player;
  $('fsBtn').replaceChildren(icon(on ? 'fullscreenExit' : 'fullscreen'));
  $('fsBtn').setAttribute('aria-label', on ? 'Exit fullscreen' : 'Fullscreen');
  $('fsBtn').title = on ? 'Exit fullscreen (f)' : 'Fullscreen (f)';
});

// Shortcuts while focus is in the player; buttons keep Space and Enter for themselves.
player.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('button')) return;
  const act = playerKey(e.key);
  if (!act) return;
  e.preventDefault();
  if (act.type === 'toggle') togglePlay();
  else if (act.type === 'skip') seek(current() + act.ms);
  else if (act.type === 'start') seek(0);
  else if (act.type === 'end') seek(total);
  else if (act.type === 'fullscreen') toggleFullscreen();
});

// Speed: a small menu inside the player, so it also works in fullscreen.
const speedBtn = $('speedBtn');
const speedMenu = $('speedMenu');
function closeSpeed(focusBack) {
  if (speedMenu.hidden) return;
  speedMenu.hidden = true;
  speedBtn.setAttribute('aria-expanded', 'false');
  if (focusBack) speedBtn.focus();
}
function setSpeed(s) {
  speed = s;
  speedBtn.textContent = `${s}×`;
  driver?.speed(speed);
  closeSpeed(true);
}
speedBtn.addEventListener('click', () => {
  if (!speedMenu.hidden) return closeSpeed(false);
  speedMenu.replaceChildren(...SPEEDS.map(s => el('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(s === speed), onclick: () => setSpeed(s) }, `${s}×`)));
  speedMenu.hidden = false;
  speedBtn.setAttribute('aria-expanded', 'true');
  speedMenu.querySelector('[aria-checked="true"]').focus();
});
speedMenu.addEventListener('keydown', e => {
  const items = [...speedMenu.children];
  const k = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(k + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
  else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeSpeed(true); }
});
document.addEventListener('pointerdown', e => { if (!e.target.closest('.p-speed')) closeSpeed(false); });

// ---------- views: Home (no ?id=) and Detail (?id=<id>) ----------

let backTo = null; // { id, off } the recording Detail showed when the user went Home
const report = err => toast(String(err?.message || err));
const overlayOpen = () => Boolean(document.querySelector('#dialog:not([hidden]), [role="menu"]:not([hidden])'));

const home = mountHome({
  store,
  folders,
  onOpen: id => openDetail(id).catch(report),
  onNew: (_source, folder) => startDesktop(folder),
  back: list => {
    const m = backTo && list.find(x => x.id === backTo.id);
    if (!m) { backTo = null; return null; } // deleted meanwhile: no stale way back
    const { off } = backTo;
    return { id: m.id, label: `Back to “${m.name}” at ${clock(off)}`, go: () => openDetail(m.id, off).catch(report) };
  },
});

// Desktop recording runs in the background's offscreen document; Chrome asks what to share, and the bar
// (src/content/desk-bar.js, also in this page) shows the stages. The list refreshes when it is saved.
const startDesktop = async folder => {
  const res = await chrome.runtime.sendMessage({ type: 'desktopStart', folder }).catch(err => ({ error: err?.message }));
  if (res?.ok) dispatchEvent(new Event('fw-desk-start'));
  else report(res?.error ?? 'Could not start the recording');
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.desktopRec?.newValue?.stage === 'saved') {
    if (!$('home').hidden) home.refresh().catch(report);
    else refreshList().catch(report);
  }
});

function route() {
  const id = globalThis.__fwSharedId ?? new URLSearchParams(location.search).get('id'); // __fwSharedId: the standalone player (src/share)
  $('home').hidden = Boolean(id);
  $('viewer').hidden = !id;
  if (id) { layout.openDock(); return refreshList(id); } // opening a recording shows its DevTools
  if (currentId) backTo = { id: currentId, off: current() };
  select(null);
  return home.refresh();
}

async function openDetail(id, off) {
  backTo = null;
  history.pushState(null, '', `?id=${encodeURIComponent(id)}`);
  await route();
  if (off && currentId === id) seek(off);
}

function goHome() {
  history.pushState(null, '', location.pathname);
  return route().catch(report);
}

async function searchHome() {
  await goHome();
  home.focusSearch();
}
// ⌘K / Ctrl+K on Detail goes to Home's search, as it does on Home.
document.addEventListener('keydown', e => {
  if ($('viewer').hidden || overlayOpen() || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return;
  e.preventDefault();
  searchHome();
});

addEventListener('popstate', () => route().catch(report));
// The store has no change events: re-read the list when the page comes back into view.
addEventListener('focus', () => {
  if (!$('home').hidden) home.refresh().catch(report);
  else refreshList().catch(report);
});
route().catch(report);
