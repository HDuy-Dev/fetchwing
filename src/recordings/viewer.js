import { resolveMode } from '../lib/theme.js';
// Same theme as the panel (shared extension origin), else dark.
let savedMode = null;
try { savedMode = JSON.parse(localStorage.getItem('fw.mode')); } catch {}
document.documentElement.dataset.mode = resolveMode(savedMode);

import { Replayer } from '../vendor/rrweb-replay.js';
import { openRecordingStore, saveRecording } from '../lib/recording-store.js';
import { packRecording, encodeRecording, decodeRecording, markers, summarize, describeAgent, interactionSteps, fileName, bytesLabel } from '../lib/recording.js';
import { el, icon, iconButton, toast, openDialog, hasFiles } from '../panel/ui.js';
import { createInspector } from './inspector.js';
import { setupLayout } from './layout.js';
import { mountHome } from './home.js';
import { moveDialog, deleteDialog } from './actions.js';
import { createFolderStore } from '../lib/folder-store.js';
import { nextAfterDelete } from '../lib/library.js';

const LEAD_MS = 150; // the replay stops this long before a click or input, so the cue is up before it happens
const FIRE_MS = 500;
const WAITS = ['1500', '2500', '4000'];

const $ = id => document.getElementById(id);
const store = openRecordingStore();
const folders = createFolderStore(chrome.storage.local);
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
let steps = []; // recorded clicks and inputs, with off = ms from the replay's start
let mode = 'auto'; // auto: announce, wait, act | manual: the user clicks the marked target
let nextStep = 0; // auto: next step to announce; manual: the step waiting for the user
let hold = null; // { timer, left } while the replay waits on an announced step
let cue = null; // { box, count } the marked target
let scale = 1;
let renaming = null; // id of the recording whose name is being edited
const durations = new Map(); // id -> ms, for unfinished recordings once loaded

const layout = setupLayout();
const inspector = createInspector({ onSeek: at => seek(at - start), onUnfold: layout.unfoldInspector });
$('importBtn').append(icon('import'));
$('detLogo').append(icon('logo'));
$('homeBtn').append(icon('home'));
$('homeBtn').addEventListener('click', () => goHome());

const clock = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const durationOf = m => (m.endedAt ? m.endedAt - m.startedAt : durations.get(m.id));

// ---------- list ----------

const meta = m => {
  const d = durationOf(m);
  // bytes is set when a recording ends; imported files may lack it.
  return `${new Date(m.startedAt).toLocaleString()} · ${d === undefined ? 'Unfinished' : clock(d)}${Number.isFinite(m.bytes) ? ` · ${bytesLabel(m.bytes)}` : ''}`;
};
const initials = name => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';

function renderList() {
  $('recList').replaceChildren(...metas.map(m => {
    if (m.id === renaming) return renameRow(m);
    const pick = el('button', { type: 'button', class: 'rec-pick', title: `${m.name}\n${meta(m)} · ${m.origin}`, 'aria-current': m.id === currentId ? 'true' : null,
      onclick: () => { if (m.id !== currentId) select(m.id); },
      ondblclick: () => startRename(m.id),
      onkeydown: e => { if (e.key === 'F2') { e.preventDefault(); startRename(m.id); } } },
    el('span', { class: 'rec-name' }, m.name),
    el('span', { class: 'hint' }, meta(m)),
    el('span', { class: 'hint rec-origin' }, m.origin));
    const more = el('button', { type: 'button', class: 'ibtn rec-more', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': `Actions for ${m.name}`, title: 'More actions',
      onclick: () => openMenu(more, m) }, icon('dots'));
    return el('li', { class: 'rec-item' }, pick, more);
  }));
  $('sideRail').replaceChildren(
    el('button', { type: 'button', class: 'tile', 'aria-label': 'Import recording (.fwrec)', 'data-tip': 'Import recording (.fwrec)', onclick: () => $('importFile').click() }, icon('import')),
    el('hr'),
    ...metas.map(m => el('button', { type: 'button', class: 'tile', 'aria-label': m.name, 'aria-current': String(m.id === currentId), 'data-tip': `${m.name}\n${meta(m)}`,
      onclick: () => { if (m.id !== currentId) select(m.id); } }, initials(m.name))));
  $('emptyHint').hidden = metas.length > 0;
}

// ---------- rename ----------

function renameRow(m) {
  const input = el('input', { value: m.name, 'aria-label': 'Recording name', maxlength: '120' });
  let done = false;
  const finish = save => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    renaming = null;
    if (save && name && name !== m.name) rename(m, name); else renderList();
    $('recList').querySelector('.rec-pick[aria-current="true"]')?.focus();
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); });
  input.addEventListener('blur', () => finish(true));
  queueMicrotask(() => { input.focus(); input.select(); });
  return el('li', { class: 'rec-item' }, el('div', { class: 'rec-rename' }, input, el('span', { class: 'hint' }, 'Enter to save · Esc to cancel')));
}

function startRename(id) {
  renaming = id;
  renderList();
}

async function rename(m, name) {
  try {
    await store.finish(m.id, { name });
  } catch (err) {
    toast(`Rename failed: ${err?.message || err}`);
    renderList();
    return;
  }
  m.name = name;
  if (rec?.meta.id === m.id) rec.meta.name = name;
  if (m.id === currentId) $('recName').textContent = name;
  renderList();
}

// ---------- the ⋯ menu ----------

let menu = null;
function closeMenu(focusBack) {
  if (!menu) return;
  const { box, button } = menu;
  menu = null;
  box.remove();
  button.setAttribute('aria-expanded', 'false');
  if (focusBack) button.focus();
}

function openMenu(button, m) {
  const same = menu?.button === button;
  closeMenu(false);
  if (same) return;
  const icons = { rename: 'edit', move: 'folder', delete: 'trash', export: 'export' };
  const item = (name, label, run, cls = '') => el('button', { type: 'button', role: 'menuitem', class: cls, onclick: () => { closeMenu(name !== 'export'); run(); } }, icon(icons[name]), label);
  const box = el('div', { class: 'menu', role: 'menu', 'aria-label': 'Recording actions' },
    item('rename', 'Rename', () => startRename(m.id)),
    item('move', 'Move to folder…', async () => { if (await moveDialog(m, folders)) await refreshList(); }),
    item('export', 'Export…', () => exportRecording(m)),
    el('div', { class: 'sep' }),
    item('delete', 'Delete…', () => confirmDelete(m), 'danger'));
  box.addEventListener('keydown', e => {
    const items = [...box.querySelectorAll('button')];
    const k = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(k + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(true); }
  });
  document.body.append(box);
  button.setAttribute('aria-expanded', 'true');
  const r = button.getBoundingClientRect();
  box.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - box.offsetHeight - 8))}px`;
  box.style.left = `${Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8))}px`;
  menu = { box, button };
  box.querySelector('button').focus();
}
document.addEventListener('pointerdown', e => { if (menu && !menu.box.contains(e.target) && !menu.button.contains(e.target)) closeMenu(false); });

async function refreshList(preferId) {
  const list = await store.list();
  if (renaming) return; // a refresh would drop the field being typed in
  metas = list;
  if (!metas.length) { history.replaceState(null, '', location.pathname); await route(); return; } // nothing left to show: Home
  renderList();
  const want = metas.some(m => m.id === preferId) ? preferId : metas.some(m => m.id === currentId) ? currentId : metas[0]?.id ?? null;
  if (want !== currentId) await select(want);
}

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

function exportRecording(m) {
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
  drawSummary();
}

function teardown() {
  setPlaying(false);
  endHold();
  hideCue();
  steps = [];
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
    // pauseAnimation off: frozen CSS animations would leave a fading-in modal invisible while paused or seeking
    replayer = new Replayer(rec.events, { root: stage, mouseTail: false, pauseAnimation: false, UNSAFE_replayCanvas: false, speed });
    ({ startTime: start, totalTime: total } = replayer.getMetaData());
    replayer.on('resize', dims => { size = dims; fit(); });
    replayer.on('finish', () => { setPlaying(false); tick(total); });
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
  steps = replayer ? interactionSteps(rec.events).map(st => ({ ...st, off: st.at - start })) : [];
  $('modeBar').hidden = !steps.length;
  setMode('auto');
  seek(0);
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
  const s = scale = Math.min(stage.clientWidth / size.width, stage.clientHeight / size.height, 1);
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
  if (playing && !hold && mode === 'auto' && nextStep < steps.length && current() >= steps[nextStep].off - LEAD_MS) announce();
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
  endHold();
  const off = Math.min(total, Math.max(0, offset));
  if (replayer) {
    quiet = true;
    try { if (playing) replayer.play(off); else replayer.pause(off); } finally { quiet = false; }
  } else pos = off;
  nextStep = firstStepFrom(off);
  tick();
}

playBtn.addEventListener('click', () => {
  if (!replayer) return;
  if (playing) {
    endHold();
    replayer.pause();
    setPlaying(false);
    tick();
    return;
  }
  const off = current() >= total ? 0 : current();
  nextStep = firstStepFrom(off);
  quiet = true;
  try { replayer.play(off); } finally { quiet = false; }
  setPlaying(true);
});

scrubber.addEventListener('input', () => (mode === 'manual' ? goStep(firstStepFrom(Number(scrubber.value))) : seek(Number(scrubber.value))));

for (const btn of document.querySelectorAll('[data-speed]')) {
  btn.addEventListener('click', () => {
    speed = Number(btn.dataset.speed);
    for (const b of document.querySelectorAll('[data-speed]')) b.setAttribute('aria-pressed', String(b === btn));
    replayer?.setConfig({ speed });
  });
}

// ---------- guided replay: the marked target, auto and manual ----------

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
}

// Auto: stop just before the step, mark its target, count down, then let the replay do it.
function announce() {
  const st = steps[nextStep];
  const node = nodeOf(st);
  replayer.pause();
  if (node) showCue(node, stepText(st, node), 'wait');
  if (!cue) { nextStep++; resume(); return; } // target gone or not visible: nothing to mark, never stall
  hold = { left: Number($('wait').value) / 1000 };
  cue.count.textContent = String(hold.left);
  $('skipBtn').hidden = false;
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

// Manual: the replay waits just before step i, which is the only target that responds.
function goStep(i) {
  nextStep = i;
  hideCue();
  if (i >= steps.length) { seek(total); $('stepNote').textContent = 'All steps done'; return; }
  seek(Math.max(0, steps[i].off - LEAD_MS));
  nextStep = i;
  $('stepNote').textContent = `Step ${i + 1} of ${steps.length}`;
  setTimeout(() => { // after rrweb has drawn the page
    const node = nodeOf(steps[i]);
    if (node && mode === 'manual' && nextStep === i) showCue(node, steps[i].kind === 'input' ? 'Click here: it fills itself' : stepText(steps[i], node), 'manual');
  }, 60);
}

function setMode(next) {
  mode = next;
  endHold();
  hideCue();
  setPlaying(false);
  replayer?.pause();
  for (const b of document.querySelectorAll('#modeBar [data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  const manual = mode === 'manual';
  playBtn.hidden = $('speed').hidden = $('waitLbl').hidden = manual;
  $('stage').classList.toggle('try', manual);
  $('stepNote').textContent = '';
  if (manual && replayer) goStep(firstStepFrom(current()));
  else nextStep = firstStepFrom(current());
}

for (const b of document.querySelectorAll('#modeBar [data-mode]')) b.addEventListener('click', () => { if (b.dataset.mode !== mode) setMode(b.dataset.mode); });
try { const w = localStorage.getItem('fw.rec.wait'); if (WAITS.includes(w)) $('wait').value = w; } catch {}
$('wait').addEventListener('change', () => { try { localStorage.setItem('fw.rec.wait', $('wait').value); } catch {} });

// A click on the replay in manual mode: on the marked target it runs the step, anywhere else the target blinks.
$('stage').addEventListener('click', e => {
  if (mode !== 'manual' || !replayer || nextStep >= steps.length) return;
  const node = nodeOf(steps[nextStep]);
  const w = replayer.wrapper.getBoundingClientRect();
  const x = (e.clientX - w.left) / scale;
  const y = (e.clientY - w.top) / scale;
  const r = node?.getBoundingClientRect();
  if (r && x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4) { goStep(nextStep + 1); return; }
  if (cue) { cue.box.classList.remove('blink'); void cue.box.offsetWidth; cue.box.classList.add('blink'); }
  toast('Not part of the recording. Try the marked target.');
});

// ---------- views: Home (no ?id=) and Detail (?id=<id>) ----------

let backTo = null; // { id, off } the recording Detail showed when the user went Home
const report = err => toast(String(err?.message || err));

const home = mountHome({
  store,
  folders,
  onOpen: id => openDetail(id).catch(report),
  // shortcut: no way yet to start a recording from this page; later tasks replace these toasts.
  onNew: source => toast(source === 'desktop' ? 'Desktop recording is coming soon' : 'Open the Fetchwing popup on the page and press Record'),
  back: list => {
    const m = backTo && list.find(x => x.id === backTo.id);
    if (!m) { backTo = null; return null; } // deleted meanwhile: no stale way back
    const { off } = backTo;
    return { id: m.id, label: `Back to “${m.name}”`, go: () => openDetail(m.id, off).catch(report) };
  },
});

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
  route().catch(report);
}

addEventListener('popstate', () => route().catch(report));
// The store has no change events: re-read the list when the page comes back into view.
addEventListener('focus', () => {
  if (!$('home').hidden) home.refresh().catch(report);
  else if (!renaming) refreshList().catch(report);
});
route().catch(report);
