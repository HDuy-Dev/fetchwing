import { resolveMode } from '../lib/theme.js';
// Same theme as the panel (shared extension origin), else dark.
let mode = null;
try { mode = JSON.parse(localStorage.getItem('fw.mode')); } catch {}
document.documentElement.dataset.mode = resolveMode(mode);

import { Replayer, EventType, IncrementalSource } from '../vendor/rrweb-replay.js';
import { openRecordingStore, saveRecording } from '../lib/recording-store.js';
import { packRecording, encodeRecording, decodeRecording, markers, fileName, bytesLabel } from '../lib/recording.js';
import { el, icon, iconButton, toast, openDialog, hasFiles } from '../panel/ui.js';
import { createInspector } from './inspector.js';

const MOUSE_CLICK = 2; // rrweb MouseInteractions.Click, not exported by the bundle
const HIGHLIGHT_MS = 800;

const $ = id => document.getElementById(id);
const store = openRecordingStore();
const stage = $('stage');
const scrubber = $('scrubber');
const playBtn = $('playBtn');

let metas = [];
let currentId = null;
let rec = null;
let replayer = null;
let start = 0; // absolute time of replay offset 0 (the first rrweb event)
let total = 0;
let pos = 0; // offset when there is nothing to replay
let size = { width: 0, height: 0 };
let speed = 1;
let playing = false;
let quiet = false; // true while rrweb applies the events before a seek point
let loadToken = 0;
const durations = new Map(); // id -> ms, for unfinished recordings once loaded

const inspector = createInspector({
  onSeek: at => seek(at - start),
  getDocument: () => replayer?.iframe.contentDocument,
  // rrweb adds its own style element to the replay; only nodes from the recording are in its mirror.
  isRecorded: node => replayer?.getMirror().getId(node) !== -1,
});

const clock = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const durationOf = m => (m.endedAt ? m.endedAt - m.startedAt : durations.get(m.id));

// ---------- list ----------

function renderList() {
  $('recList').replaceChildren(...metas.map(m => {
    const d = durationOf(m);
    return el('li', { class: 'rec-item' },
      el('button', { type: 'button', class: 'rec-pick', 'aria-current': m.id === currentId ? 'true' : null, onclick: () => { if (m.id !== currentId) select(m.id); } },
        el('span', { class: 'rec-name' }, m.name),
        // bytes is set when a recording ends; imported files may lack it.
        el('span', { class: 'hint' }, `${new Date(m.startedAt).toLocaleString()} · ${d === undefined ? 'Unfinished' : clock(d)}${Number.isFinite(m.bytes) ? ` · ${bytesLabel(m.bytes)}` : ''}`),
        el('span', { class: 'hint rec-origin' }, m.origin)),
      iconButton('trash', 'Delete recording', () => confirmDelete(m)));
  }));
  $('emptyHint').hidden = metas.length > 0;
}

async function refreshList(preferId) {
  metas = await store.list();
  renderList();
  const want = metas.some(m => m.id === preferId) ? preferId : metas.some(m => m.id === currentId) ? currentId : metas[0]?.id ?? null;
  if (want !== currentId) await select(want);
}

function confirmDelete(m) {
  openDialog((box, close) => box.append(
    el('h2', {}, 'Delete recording?'),
    el('p', {}, `"${m.name}" will be deleted from this device. This cannot be undone.`),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn', onclick: close }, 'Cancel'),
      el('button', { type: 'button', class: 'btn danger', onclick: async () => {
        close();
        // Through the background: it also stops the recording if this one is still running.
        const res = await chrome.runtime.sendMessage({ type: 'deleteRecording', id: m.id });
        if (!res?.ok) toast(res?.error || 'Could not delete the recording');
        await refreshList();
      } }, 'Delete'))));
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
  await refreshList(id);
  toast('Recording imported');
}

$('importBtn').addEventListener('click', () => $('importFile').click());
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

$('exportBtn').addEventListener('click', () => {
  if (!rec) return;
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
          download(await encodeRecording(rec, { blankSecrets: secrets.checked }), fileName(rec.meta));
          close();
        } catch (err) {
          toast(`Export failed: ${err?.message || err}`);
        } finally {
          btn.disabled = false;
        }
      } }, 'Export'))));
});

// ---------- replay ----------

async function select(id) {
  const token = ++loadToken;
  currentId = id;
  renderList();
  if (id) history.replaceState(null, '', `?id=${encodeURIComponent(id)}`);
  teardown();
  $('view').hidden = !id;
  if (!id) return;
  $('recName').textContent = metas.find(m => m.id === id)?.name ?? '';
  $('recInfo').textContent = 'Loading…';
  const found = await store.load(id);
  if (token !== loadToken) return;
  if (!found) { toast('Recording not found'); await refreshList(); return; }
  rec = packRecording(found.meta, found.chunks);
  const { meta } = rec;
  const lastEvent = rec.events.at(-1)?.timestamp;
  if (!meta.endedAt && lastEvent) { durations.set(id, lastEvent - meta.startedAt); renderList(); }
  const d = durationOf(meta);
  $('recName').textContent = meta.name;
  $('recInfo').textContent = `${new Date(meta.startedAt).toLocaleString()} · ${d === undefined ? 'Unfinished' : clock(d)} · ${meta.origin}`;
  $('sizeBanner').hidden = meta.stopReason !== 'size';
  inspector.setRecording(rec);
  setupReplay();
}

function teardown() {
  setPlaying(false);
  replayer?.destroy();
  replayer = null;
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
    replayer = new Replayer(rec.events, { root: stage, mouseTail: true, UNSAFE_replayCanvas: false, speed });
    ({ startTime: start, totalTime: total } = replayer.getMetaData());
    replayer.on('resize', dims => { size = dims; fit(); });
    replayer.on('finish', () => { setPlaying(false); tick(total); inspector.refreshDom(); });
    replayer.on('event-cast', highlight);
  } catch (err) {
    // The lists still work without a replay, from the recording's start.
    replayer?.destroy();
    replayer = null;
    start = rec.meta.startedAt;
    total = 0;
    stage.textContent = '';
    stage.append(el('div', { class: 'pane-hint' }, icon('info'), el('span', {}, err.message || 'This recording cannot be replayed')));
  }
  playBtn.disabled = !replayer;
  scrubber.disabled = !replayer;
  scrubber.max = String(total);
  drawMarks();
  seek(0);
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

const current = () => (replayer ? Math.min(total, replayer.getCurrentTime()) : pos);

function tick(off = current()) {
  scrubber.value = String(off);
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
  playBtn.title = on ? 'Pause' : 'Play';
  if (on) requestAnimationFrame(frame);
}

function seek(offset) {
  const off = Math.min(total, Math.max(0, offset));
  if (replayer) {
    quiet = true;
    try { if (playing) replayer.play(off); else replayer.pause(off); } finally { quiet = false; }
  } else pos = off;
  tick();
  if (!playing) requestAnimationFrame(() => inspector.refreshDom());
}

playBtn.addEventListener('click', () => {
  if (!replayer) return;
  if (playing) {
    replayer.pause();
    setPlaying(false);
    tick();
    inspector.refreshDom();
    return;
  }
  const off = current() >= total ? 0 : current();
  quiet = true;
  try { replayer.play(off); } finally { quiet = false; }
  setPlaying(true);
});

scrubber.addEventListener('input', () => seek(Number(scrubber.value)));

for (const btn of document.querySelectorAll('[data-speed]')) {
  btn.addEventListener('click', () => {
    speed = Number(btn.dataset.speed);
    for (const b of document.querySelectorAll('[data-speed]')) b.setAttribute('aria-pressed', String(b === btn));
    replayer?.setConfig({ speed });
  });
}

// A box over the replay (not a style on the page's node, which later mutations would overwrite).
function flash(className, rect) {
  const box = el('div', { class: className, style: `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px` });
  replayer.wrapper.append(box);
  setTimeout(() => box.remove(), HIGHLIGHT_MS);
}

function outline(id) {
  const node = replayer.getMirror().getNode(id);
  if (node?.nodeType === Node.ELEMENT_NODE) flash('target-outline', node.getBoundingClientRect());
}

function highlight(e) {
  if (quiet || !playing || e.type !== EventType.IncrementalSnapshot) return;
  const d = e.data;
  if (d.source === IncrementalSource.MouseInteraction && d.type === MOUSE_CLICK) {
    if (typeof d.x === 'number') flash('click-pulse', { left: d.x, top: d.y, width: 0, height: 0 });
    outline(d.id);
  } else if (d.source === IncrementalSource.Input) outline(d.id);
}

// The store has no change events: re-read the list when the page comes back into view.
addEventListener('focus', () => refreshList().catch(err => toast(String(err?.message || err))));
refreshList(new URLSearchParams(location.search).get('id')).catch(err => toast(String(err?.message || err)));
