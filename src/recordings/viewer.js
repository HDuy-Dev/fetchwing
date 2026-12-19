import { resolveMode } from '../lib/theme.js';
// Same theme as the panel (shared extension origin), else dark.
let savedMode = null;
try { savedMode = JSON.parse(localStorage.getItem('fw.mode')); } catch {}
document.documentElement.dataset.mode = resolveMode(savedMode);

import { Replayer } from '../vendor/rrweb-replay.js';
import { openRecordingStore, saveRecording } from '../lib/recording-store.js';
import { packRecording, encodeRecording, decodeRecording, markers, summarize, describeAgent, interactionSteps, fileName } from '../lib/recording.js';
import { el, icon, toast, openDialog, hasFiles } from '../panel/ui.js';
import { createInspector } from './inspector.js';
import { setupLayout } from './layout.js';
import { mountHome } from './home.js';
import { renameDialog, moveDialog, deleteDialog } from './actions.js';
import { createFolderStore } from '../lib/folder-store.js';
import { nextAfterDelete, folderKey, folderList, relativeDate, thumbStyle, sourceLabel } from '../lib/library.js';
import { playerKey } from '../lib/player-keys.js';
import { videoTotal } from '../lib/video-recording.js';

const LEAD_MS = 150; // the replay stops this long before a click or input, so the cue is up before it happens
const FIRE_MS = 500;
const WAIT_MS = 2500; // auto replay holds this long on each announced click or input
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
let quiet = false; // true while rrweb applies the events before a seek point
let loadToken = 0;
let steps = []; // recorded clicks and inputs, with off = ms from the replay's start
let nextStep = 0; // the next step to announce
let hold = null; // { timer, left } while the replay waits on an announced step
let cue = null; // { box, count } the marked target
let folderNames = [];
const openGroups = new Set(); // open Library folder groups, by folder key ('' = No folder)
let openedFor = null; // 'id\nfolder key' of the group last opened automatically
const durations = new Map(); // id -> ms, for unfinished recordings once loaded

const layout = setupLayout();
const inspector = createInspector({
  onSeek: (at, play) => { seek(at - start); if (play !== undefined && play !== playing) togglePlay(); },
  onUnfold: layout.openDock,
});
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
$('detLogo').append(icon('logo'));
$('homeBtn').append(icon('home'));
$('libBtn').append(icon('library'));
$('toolsBtn').append(icon('code'));
$('renameBtn').append(icon('edit'));
$('moveBtn').append(icon('folder'));
$('deleteBtn').append(icon('trash'));
$('searchBtn').prepend(icon('search'));
$('searchKbd').textContent = isMac ? '⌘ K' : 'Ctrl K';
$('searchBtn').title = `Search all recordings (${isMac ? '⌘K' : 'Ctrl+K'})`;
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

function row(m) {
  const { hue, initial } = thumbStyle(m.origin);
  const d = durationOf(m);
  const now = m.id === currentId;
  return el('button', { type: 'button', class: 'lib-row', 'aria-current': String(now), title: m.name, onclick: () => { if (!now) select(m.id); } },
    el('span', { class: 'lib-thumb', style: `--h:${hue}`, 'aria-hidden': 'true' }, el('span', { class: 'lib-initial' }, initial),
      d === undefined ? null : el('span', { class: 'lib-dur' }, clock(d))),
    el('span', { class: 'lib-info' },
      el('b', {}, m.name),
      el('span', {}, `${relativeDate(m.startedAt)} · ${sourceLabel(m)}`),
      now ? el('span', { class: 'lib-now' }, 'Now playing') : null));
}

function renderList() {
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

const currentMeta = () => metas.find(m => m.id === currentId);
$('renameBtn').addEventListener('click', async () => { const m = currentMeta(); if (m && await renameDialog(m)) await refreshList(); });
$('moveBtn').addEventListener('click', async () => { const m = currentMeta(); if (m && await moveDialog(m, folders)) await refreshList(); });
$('deleteBtn').addEventListener('click', () => { const m = currentMeta(); if (m) confirmDelete(m).catch(report); });
$('exportBtn').addEventListener('click', () => { const m = currentMeta(); if (m) (m.kind === 'video' ? exportVideo(m) : exportRecording(m)); });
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

const webm = chunks => new Blob(chunks, { type: chunks[0]?.type || 'video/webm' });

function exportRecording(m) {
  if (m.kind === 'video') return; // a .fwrec is JSON: the video Blobs would become {}
  const secrets = el('input', { type: 'checkbox' });
  openDialog((box, close) => box.append(
    el('h2', {}, 'Export recording'),
    el('label', { class: 'check' }, secrets, 'Leave out secret headers and cookies'),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn', onclick: close }, 'Cancel'),
      el('button', { type: 'button', class: 'btn-primary', onclick: async e => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const found = await store.load(m.id);
          if (!found) throw new Error('Recording not found');
          const packed = packRecording(found.meta, found.chunks);
          download(await encodeRecording(packed, { blankSecrets: secrets.checked }), fileName(packed.meta));
          close();
        } catch (err) {
          toast(`Export failed: ${err?.message || err}`);
        } finally {
          btn.disabled = false;
        }
      } }, 'Export'))));
}

// ---------- replay ----------

async function select(id) {
  const token = ++loadToken;
  currentId = id;
  renderList();
  if (id) history.replaceState(null, '', `?id=${encodeURIComponent(id)}`);
  teardown();
  $('viewer').classList.toggle('is-video', metas.find(m => m.id === id)?.kind === 'video');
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
  $('exportBtn').textContent = isVideo ? 'Export video' : 'Export .fwrec';
  $('exportBtn').title = isVideo ? 'Save this recording as a .webm video' : 'Save this recording as a .fwrec file';
  const lastEvent = rec.events.at(-1)?.timestamp;
  if (!meta.endedAt && lastEvent) { durations.set(id, lastEvent - meta.startedAt); renderList(); }
  const d = durationOf(meta);
  $('recName').textContent = meta.name;
  $('recInfo').textContent = `${new Date(meta.startedAt).toLocaleString()} · ${d === undefined ? 'Unfinished' : clock(d)} · ${meta.origin}`;
  $('sizeBanner').hidden = meta.stopReason !== 'size';
  inspector.setRecording(rec);
  if (isVideo) { setupVideo(); $('recSum').textContent = ''; return; }
  setupReplay();
  drawSummary();
}

function teardown() {
  setPlaying(false);
  endHold();
  hideCue();
  steps = [];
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
    replayer = new Replayer(rec.events, { root: stage, mouseTail: false, pauseAnimation: false, UNSAFE_replayCanvas: false, speed });
    ({ startTime: start, totalTime: total } = replayer.getMetaData());
    replayer.on('resize', dims => { size = dims; fit(); });
    replayer.on('finish', () => { setPlaying(false); tick(total); });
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
  steps = replayer ? interactionSteps(rec.events).map(st => ({ ...st, off: st.at - start })) : [];
  nextStep = 0;
  seek(0);
}

function enableControls(on) {
  for (const b of [playBtn, $('rwBtn'), $('fwBtn'), scrubber]) b.disabled = !on;
  scrubber.max = String(total);
}

// Desktop recordings: one WebM in a <video>, driven by the same controls. No steps, marks or dock.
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
  const sum = summarize(rec);
  const chip = (n, label, at) => el('button', { type: 'button', class: `sum-btn${n ? ' sum-bad' : ''}`, disabled: !n || !replayer, title: n ? 'Jump to the first one' : '',
    onclick: () => seek(at - start) }, `${n} ${label}`);
  const bits = env ? [describeAgent(env.userAgent), env.viewport?.every(Boolean) ? `${env.viewport[0]}×${env.viewport[1]}` : '', env.timeZone, env.language, env.url].filter(Boolean) : [];
  $('recSum').replaceChildren(
    chip(sum.errors, sum.errors === 1 ? 'console error' : 'console errors', sum.firstError),
    chip(sum.failed, sum.failed === 1 ? 'failed request' : 'failed requests', sum.firstFailed),
    ...(bits.length ? [el('span', { class: 'hint', title: env.userAgent }, bits.join(' · '))] : []),
  );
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
  if (playing && !hold && nextStep < steps.length && current() >= steps[nextStep].off - LEAD_MS) announce();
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
  endHold();
  const off = Math.min(total, Math.max(0, offset));
  if (driver) {
    quiet = true;
    try { if (playing) driver.play(off); else driver.pause(off); } finally { quiet = false; }
  } else pos = off;
  nextStep = firstStepFrom(off);
  tick();
}

function togglePlay() {
  if (!driver || playBtn.disabled) return;
  if (playing) {
    endHold();
    driver.pause();
    setPlaying(false);
    tick();
    return;
  }
  const off = current() >= total ? 0 : current();
  nextStep = firstStepFrom(off);
  quiet = true;
  try { driver.play(off); } finally { quiet = false; }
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

// ---------- guided replay: auto replay marks each click or input and waits before it ----------

const firstStepFrom = off => { const i = steps.findIndex(st => st.off - LEAD_MS >= off); return i < 0 ? steps.length : i; };
const nodeOf = st => { const n = replayer?.getMirror().getNode(st.id); return n?.nodeType === Node.ELEMENT_NODE ? n : null; };

function describe(node) {
  const t = (node.getAttribute('aria-label') || node.textContent || node.value || node.getAttribute('placeholder') || node.getAttribute('name') || node.localName).trim().replace(/\s+/g, ' ');
  return t.length > 24 ? `${t.slice(0, 23)}…` : t;
}

// The ring and its label sit in the page's own coordinates, over the replay (not on the page's node,
// which later mutations would overwrite). The label goes where there is room.
function showCue(node, text, kind) {
  hideCue();
  const r = node.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const count = el('span', { class: 'cue-count' });
  const box = el('div', { class: `cue ${kind}${r.bottom + 56 > size.height ? ' above' : ''}`, style: `left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px` },
    el('div', { class: 'cue-tag' }, el('span', {}, text), count));
  replayer.wrapper.append(box);
  cue = { box, count };
  // The page may still be moving (smooth scroll, a modal sliding in): follow the element until the cue goes.
  const follow = () => {
    if (cue?.box !== box) return;
    const n = node.getBoundingClientRect();
    if (n.width && n.height) Object.assign(box.style, { left: `${n.left - 3}px`, top: `${n.top - 3}px`, width: `${n.width + 6}px`, height: `${n.height + 6}px` });
    requestAnimationFrame(follow);
  };
  requestAnimationFrame(follow);
}

function hideCue() {
  cue?.box.remove();
  cue = null;
}

function stepText(st, node) {
  if (st.kind === 'click') return `Click "${describe(node)}"`;
  return node.type === 'password' || !st.text ? 'Type in this field' : `Type "${st.text.length > 24 ? `${st.text.slice(0, 23)}…` : st.text}"`;
}

function endHold() {
  if (!hold) return;
  clearInterval(hold.timer);
  hold = null;
  $('skipBtn').hidden = true;
  player.classList.remove('holding');
}

// Auto: stop just before the step, mark its target, count down, then let the replay do it.
function announce() {
  const st = steps[nextStep];
  const node = nodeOf(st);
  replayer.pause();
  if (node) showCue(node, stepText(st, node), 'wait');
  if (!cue) { nextStep++; resume(); return; } // target gone or not visible: nothing to mark, never stall
  hold = { left: WAIT_MS / 1000 };
  cue.count.textContent = String(hold.left);
  $('skipBtn').hidden = false;
  player.classList.add('holding'); // keeps the controls, and Skip wait, in view
  hold.timer = setInterval(() => {
    hold.left--;
    if (cue) cue.count.textContent = String(hold.left);
    if (hold.left <= 0) go();
  }, 1000);
}

function go() {
  endHold();
  cue?.box.classList.add('fire');
  const box = cue?.box;
  setTimeout(() => { if (cue?.box === box) hideCue(); }, FIRE_MS);
  nextStep++;
  resume();
}

function resume() {
  quiet = true;
  try { replayer.play(current()); } finally { quiet = false; }
}

$('skipBtn').addEventListener('click', () => hold && go());

// ---------- views: Home (no ?id=) and Detail (?id=<id>) ----------

let backTo = null; // { id, off } the recording Detail showed when the user went Home
const report = err => toast(String(err?.message || err));
const overlayOpen = () => Boolean(document.querySelector('#dialog:not([hidden]), [role="menu"]:not([hidden])'));

const home = mountHome({
  store,
  folders,
  onOpen: id => openDetail(id).catch(report),
  // shortcut: a tab recording still starts from the popup; a later task replaces this toast.
  onNew: (source, folder) => (source === 'desktop' ? openCapture(folder).catch(report) : toast('Open the Fetchwing popup on the page and press Record')),
  back: list => {
    const m = backTo && list.find(x => x.id === backTo.id);
    if (!m) { backTo = null; return null; } // deleted meanwhile: no stale way back
    const { off } = backTo;
    return { id: m.id, label: `Back to “${m.name}” at ${clock(off)}`, go: () => openDetail(m.id, off).catch(report) };
  },
});

// The capture window is the recording bar; it opens the saved recording back in this tab.
async function openCapture(folder) {
  const tab = await chrome.tabs.getCurrent();
  const q = new URLSearchParams();
  if (folder) q.set('folder', folder);
  if (tab) q.set('tab', tab.id);
  await chrome.windows.create({ url: new URL(`capture.html?${q}`, location.href).href, type: 'popup', width: 380, height: 150 });
}

function route() {
  const id = new URLSearchParams(location.search).get('id');
  $('home').hidden = Boolean(id);
  $('viewer').hidden = !id;
  if (id) return refreshList(id);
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
