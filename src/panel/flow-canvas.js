// The flow canvas: blocks and edges on a pannable, zoomable world, with editing.

import { FAR_ZOOM, GRID, BLOCK, zoomAt, fitView, snap, midEllipsis, edgeLabel, blockSize, resizeBlock, lineChars } from '../lib/flow-view.js';
import { edgeVars, fingerprintOf, isLogic, upstream } from '../lib/flow-graph.js';
import { newLogicBlock } from '../lib/logic-block.js';
import { newNote, notesOf, NOTE_SIZE } from '../lib/flow-note.js';
import { imagesOf, arrowsOf, validArrow, arrowEnds, displaySize } from '../lib/flow-image.js';
import { isCanvasPaste, partitionFiles, tooBig, rejectMessage } from '../lib/image-input-rules.js';
import { blockStatus, runFromHere, envChanged } from '../lib/flow-record.js';
import { envVars } from '../lib/vars.js';
import { newId } from '../lib/model.js';
import { el, toast, showMenu } from './ui.js';
import { createMinimap } from './flow-minimap.js';
import { createNotes } from './flow-notes.js';
import { createImages } from './flow-images.js';
import { encodeImage } from './image-input.js';

const SVG = 'http://www.w3.org/2000/svg';
const W = BLOCK.w; // a new block's width
const PORT_Y = 33; // ports sit this far below the block's top
const DRAG_TYPE = 'application/x-fetchwing-request';
const ICON = { idle: '', queued: '', running: '', ok: '✓', bad: '✕', skip: '⊘', warn: '!' };
const CLASS = { ok: 'ok', failed: 'bad', skipped: 'skip', missing: 'warn', running: 'running', queued: 'queued' };
const TEXT = { idle: 'Not run', queued: 'Queued', running: 'Running…', skipped: 'Skipped', missing: 'Missing variable' };

const svgEl = (tag, attrs = {}) => {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};
const sameEdge = (a, b) => a && b && a.from === b.from && a.to === b.to;
const isEditable = t => t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"]');

// What the status line says: the run's state when there is one, otherwise the analysis.
function statusOf(entry, result) {
  if (result && result.state !== 'idle') {
    const cls = CLASS[result.state] ?? 'idle';
    let text = TEXT[result.state] ?? result.state;
    if (result.logic && (result.state === 'ok' || result.state === 'failed')) {
      text = result.state === 'ok' ? 'Done' : result.error || 'Failed';
    } else if (result.state === 'ok' || result.state === 'failed') {
      text = result.response ? String(result.response.status) : result.error || 'Failed';
    }
    return { cls, text, fromRun: true };
  }
  if (entry?.deleted) return { cls: 'bad', text: 'Request deleted' };
  if (entry?.conflicts.length) return { cls: 'warn', text: `Conflict ${entry.conflicts.join(', ')}` };
  if (entry?.missing.length) return { cls: 'warn', text: `Missing ${entry.missing.join(', ')}` };
  return { cls: 'idle', text: TEXT.idle };
}

// options: { onSelect(blockId|null), onChange(patch) -> Promise<{ok}>, onRunFrom(blockId), onOpenRequest(requestId),
//            onBlockChange(blockId, patch) -> Promise<{ok}>, onLogicAdded?(blockId), store?, viewKey? (where the pan/zoom is kept),
//            onNoteAdd(note), onNoteChange(noteId, patch), onNoteRemove(noteId), each -> Promise<{ok}>,
//            imageStore (openImageStore()), getSync() -> { signedIn, syncing, available }, onSignIn(),
//            onImageAdd(image), onImageChange(imageId, patch), onImageRemove(imageId), each -> Promise<{ok}>,
//            onArrowAdd({ from, to }), onArrowRemove({ from, to }), each -> Promise<{ok}>,
//            pickFiles() -> Promise<File[]> (opens the file picker; must be called during a click) }
export function createCanvas(container, { onSelect, onChange, onBlockChange, onRunFrom, onOpenRequest, onLogicAdded, onNoteAdd, onNoteChange, onNoteRemove,
  imageStore, getSync, onSignIn, onImageAdd, onImageChange, onImageRemove, onArrowAdd, onArrowRemove, pickFiles, store, viewKey }) {
  const grid = el('div', { class: 'grid', 'aria-hidden': 'true' });
  const edgesSvg = svgEl('svg', { class: 'edges' });
  const labels = el('div', { class: 'labels' });
  const world = el('div', { class: 'world' }, edgesSvg, labels);
  const pct = el('button', { type: 'button', class: 'pct', title: 'Reset to 100% (⌘0)' }, '100%');
  const zoomBtn = (text, title, fn) => el('button', { type: 'button', title, 'aria-label': title, onclick: fn }, text);
  const zoomBar = el('div', { class: 'zoom' },
    zoomBtn('−', 'Zoom out (⌘−)', () => zoomBy(1 / 1.25)), pct,
    zoomBtn('+', 'Zoom in (⌘+)', () => zoomBy(1.25)), zoomBtn('⤢', 'Fit (⇧1)', () => fit()));
  pct.addEventListener('click', () => zoomTo(1));
  const root = el('div', { class: 'canvas', tabindex: '0', 'aria-label': 'Flow canvas' }, grid, world, zoomBar);
  container.append(root);

  let ws = null, flow = null, run = null, analysis = new Map(), selectedId = null;
  let selectedEdge = null;
  let selectedArrow = null; // { from, to } of an arrow to or from an image
  let selectedNoteId = null;
  let selectedImageId = null;
  let wantedImageId = null; // a new image to select once it comes back from storage
  const nodes = new Map(); // blockId -> element
  const pending = new Map(); // blockId -> { x, y } saved but not yet back from storage
  let drag = null; // { id, x, y } while a block is being moved
  let sizing = null; // { id, w, h } while a block is being resized
  const pendingSize = new Map(); // blockId -> { w, h } saved but not yet back from storage
  let spaceDown = false, hover = false;
  let pointer = null; // { x, y } in client units while the pointer is over the canvas

  const saved = store && viewKey ? store.get(viewKey, null) : null;
  let view = saved && Number.isFinite(saved.k) ? saved : { x: 40, y: 40, k: 1 };
  let placed = Boolean(saved);
  let saveTimer = null;
  const saveView = () => {
    if (!store || !viewKey) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => store.set(viewKey, view), 250);
  };

  // ---------- view ----------
  function applyView() {
    world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`;
    world.classList.toggle('far', view.k < FAR_ZOOM);
    pct.textContent = `${Math.round(view.k * 100)}%`;
    const g = GRID * view.k, r = Math.max(0.6, view.k);
    const ox = ((view.x % g) + g) % g, oy = ((view.y % g) + g) % g;
    grid.style.background = `radial-gradient(circle at ${ox}px ${oy}px, var(--divider) ${r}px, transparent ${r + 0.4}px) 0 0 / ${g}px ${g}px`;
    notes.position();
    minimap.update();
  }
  const setView = (next, persist = true) => { view = next; placed = true; applyView(); if (persist) saveView(); };
  const centerPoint = () => [root.clientWidth / 2, root.clientHeight / 2];
  const zoomBy = f => setView(zoomAt(view, view.k * f, ...centerPoint()));
  const zoomTo = k => setView(zoomAt(view, k, ...centerPoint()));
  const toWorld = (clientX, clientY) => {
    const r = root.getBoundingClientRect();
    return { x: (clientX - r.left - view.x) / view.k, y: (clientY - r.top - view.y) / view.k };
  };
  const posOf = b => (drag?.id === b.id ? drag : pending.get(b.id)) ?? b;
  const sizeOf = b => blockSize((sizing?.id === b.id ? sizing : pendingSize.get(b.id)) ?? b);
  const widthOf = b => sizeOf(b).w;
  const blockRect = b => ({ ...posOf(b), w: widthOf(b), h: nodes.get(b.id)?.offsetHeight || 80 });
  const hasContent = () => Boolean(flow && (flow.blocks.length || notesOf(flow).length || imagesOf(flow).length));
  // What the minimap draws: blocks coloured by status, notes by paper, images in a neutral colour.
  const scene = () => ({
    view, width: root.clientWidth, height: root.clientHeight,
    items: [
      ...(flow?.blocks ?? []).map(b => {
        const status = [...(nodes.get(b.id)?.classList ?? [])].find(c => c.startsWith('n-'));
        return { ...blockRect(b), cls: status?.slice(2) ?? 'idle' };
      }),
      ...notes.items().map(n => ({ x: n.x, y: n.y, w: n.w, h: n.h, cls: `mm-note mm-${n.color}` })),
      ...images.items().map(i => ({ x: i.x, y: i.y, w: i.w, h: i.h, cls: 'mm-image' })),
    ],
  });

  function fit() {
    if (!flow || !root.clientWidth) return;
    const rects = [...flow.blocks.map(blockRect), ...notes.items(), ...images.items()];
    setView(fitView(rects, root.clientWidth, root.clientHeight));
  }

  function center(blockId) {
    const b = flow?.blocks.find(x => x.id === blockId);
    if (!b) return;
    const p = posOf(b), k = Math.max(view.k, 0.8);
    world.style.transition = 'transform .25s ease';
    setView({ k, x: root.clientWidth / 2 - (p.x + widthOf(b) / 2) * k, y: root.clientHeight / 2 - (p.y + PORT_Y) * k });
    setTimeout(() => { world.style.transition = ''; }, 260);
  }

  // ---------- drawing ----------
  // The block's current fingerprint, or null when it can't run (its request is gone).
  const currentFingerprint = b => fingerprintOf(ws, b, envVars(ws));

  function paintNode(node, b) {
    const logic = isLogic(b);
    const entry = analysis.get(b.id);
    const request = entry?.request;
    const gone = ws?.items?.[b.requestId];
    const name = logic ? b.name || 'Logic' : request?.name ?? gone?.name ?? 'Deleted request';
    const method = logic ? 'JS' : request?.method ?? '';
    const result = run?.blocks?.[b.id];
    const st = statusOf(entry, result);
    const fp = (logic || request) && result && (result.state === 'ok' || result.state === 'failed') ? currentFingerprint(b) : null;
    const outdated = fp !== null && blockStatus(run, b.id, fp).outdated;
    const flags = [];
    if (st.fromRun) {
      if (entry?.deleted) flags.push(['bad', 'Request deleted']);
      for (const n of entry?.missing ?? []) flags.push(['warn', `! Missing ${n}`]);
      for (const n of entry?.conflicts ?? []) flags.push(['warn', `! Conflict ${n}`]);
    }
    const mocked = !logic && (result?.state === 'ok' || result?.state === 'failed' ? Boolean(result.mock) : Boolean(request?.mock?.enabled));
    const outNames = (b.outputs || []).map(o => o.name);
    const chars = lineChars(widthOf(b));
    const middle = logic
      ? el('div', { class: 'u', title: outNames.join(', ') }, outNames.length ? midEllipsis(`→ ${outNames.join(', ')}`, chars) : 'No outputs')
      : request ? el('div', { class: 'u', title: request.url }, midEllipsis(request.url, chars)) : null;
    const changedWhat = logic ? 'The script changed after this run' : 'The request changed after this run';
    node.className = `node n-${st.cls}${logic ? ' logic' : ''}${b.id === selectedId ? ' sel' : ''}${mocked ? ' mocked' : ''}${drag?.id === b.id ? ' dragging' : ''}${sizing?.id === b.id ? ' resizing' : ''}`;
    node.setAttribute('aria-label', `${method} ${name}: ${st.text}`.trim());
    node.replaceChildren(...[
      el('span', { class: 'port in', 'aria-hidden': 'true' }),
      el('span', { class: 'port out', title: 'Drag to connect to another block', 'aria-hidden': 'true' }),
      el('div', { class: 't' },
        method ? el('span', { class: `m ${method}` }, method) : null,
        el('span', { class: 'nm', title: name }, name),
        mocked ? el('span', { class: 'badge', title: 'Answered by the mock' }, 'MOCK') : null),
      middle,
      el('div', { class: `st s-${st.cls}` },
        el('span', { class: 'ico', 'aria-hidden': 'true' }, ICON[st.cls]),
        el('span', { class: 'txt', title: st.text }, st.text),
        outdated ? el('span', { class: 'stale', title: changedWhat }, 'outdated') : null),
      flags.length ? el('div', { class: 'flags' }, flags.map(([c, t]) => el('span', { class: `flag ${c}` }, t))) : null,
      el('span', { class: 'grip', title: 'Drag to resize. Double-click to reset.', 'aria-hidden': 'true' }),
    ].filter(Boolean));
  }

  function layout() {
    if (!flow) return;
    const pos = new Map(flow.blocks.map(b => [b.id, posOf(b)]));
    for (const b of flow.blocks) {
      const node = nodes.get(b.id), p = pos.get(b.id), size = sizeOf(b);
      node.style.left = `${p.x}px`;
      node.style.top = `${p.y}px`;
      node.style.width = `${size.w}px`;
      node.style.minHeight = size.h === null ? '' : `${size.h}px`;
    }
    const widths = new Map(flow.blocks.map(b => [b.id, widthOf(b)]));
    // The svg covers every block and image so its edges and arrows can be clicked.
    const imageRects = images.items();
    const xs = [...pos.values()].map(p => p.x), ys = [...pos.values()].map(p => p.y);
    const rights = [...pos].map(([id, p]) => p.x + widths.get(id));
    const bottoms = flow.blocks.map(b => pos.get(b.id).y + (nodes.get(b.id)?.offsetHeight || 80));
    const x0 = Math.min(0, ...xs, ...imageRects.map(i => i.x)) - 400, y0 = Math.min(0, ...ys, ...imageRects.map(i => i.y)) - 400;
    const w = Math.max(0, ...rights, ...imageRects.map(i => i.x + i.w)) + 400 - x0;
    const h = Math.max(0, ...bottoms, ...imageRects.map(i => i.y + i.h)) + 400 - y0;
    Object.assign(edgesSvg.style, { left: `${x0}px`, top: `${y0}px` });
    edgesSvg.setAttribute('width', w);
    edgesSvg.setAttribute('height', h);
    edgesSvg.setAttribute('viewBox', `${x0} ${y0} ${w} ${h}`);
    edgesSvg.replaceChildren(arrowheads());
    labels.replaceChildren();
    for (const e of flow.edges) {
      const a = pos.get(e.from), b = pos.get(e.to);
      if (!a || !b) continue;
      const x1 = a.x + widths.get(e.from), y1 = a.y + PORT_Y, x2 = b.x, y2 = b.y + PORT_Y, c = Math.max(50, (x2 - x1) / 2);
      const d = `M${x1} ${y1} C ${x1 + c} ${y1}, ${x2 - c} ${y2}, ${x2} ${y2}`;
      const sa = run?.blocks?.[e.from]?.state, sb = run?.blocks?.[e.to]?.state;
      const state = sa === 'failed' || sa === 'skipped' || sa === 'missing' ? 'blocked'
        : sa === 'ok' && sb === 'running' ? 'flowing' : sa === 'ok' ? 'passed' : '';
      const sel = sameEdge(e, selectedEdge) ? ' sel' : '';
      const hit = svgEl('path', { d, class: 'hit' });
      const pick = ev => { ev.stopPropagation(); if (ev.button === 0) selectEdge(e); };
      hit.addEventListener('pointerdown', pick);
      edgesSvg.append(svgEl('path', { d, class: `${state}${sel}`.trim() }), hit);
      const vars = edgeVars(ws, flow, e);
      if (vars.length) {
        const { text, title } = edgeLabel(vars);
        const label = el('span', { class: `vlabel${sa === 'ok' ? ' passed' : ''}${sel}`, title }, text);
        label.style.left = `${(x1 + x2) / 2}px`;
        label.style.top = `${(y1 + y2) / 2}px`;
        label.addEventListener('pointerdown', pick);
        labels.append(label);
      }
    }
    paintArrows(imageRects);
    minimap.update();
  }

  // Arrowheads for arrows, plain and selected; replaceChildren drops them, so each layout adds them again.
  function arrowheads() {
    const marker = (id, size, cls) => {
      const m = svgEl('marker', { id, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: size, markerHeight: size, orient: 'auto-start-reverse' });
      m.append(svgEl('path', { d: 'M0 0 L10 5 L0 10 z', class: cls }));
      return m;
    };
    const defs = svgEl('defs');
    defs.append(marker('fw-arrowhead', '8', 'arrowhead'), marker('fw-arrowhead-sel', '7', 'arrowhead-sel'));
    return defs;
  }

  // Dashed arrows to and from images; each end attaches to the side facing the other end.
  function paintArrows(imageRects) {
    const rects = new Map(imageRects.map(i => [i.id, i]));
    for (const b of flow.blocks) rects.set(b.id, blockRect(b));
    const out = { left: [-50, 0], right: [50, 0], top: [0, -50], bottom: [0, 50] };
    for (const arrow of arrowsOf(flow)) {
      const a = rects.get(arrow.from), b = rects.get(arrow.to);
      if (!a || !b) continue;
      const { x1, y1, x2, y2, side1, side2 } = arrowEnds(a, b);
      const [dx1, dy1] = out[side1], [dx2, dy2] = out[side2];
      const d = `M${x1} ${y1} C ${x1 + dx1} ${y1 + dy1}, ${x2 + dx2} ${y2 + dy2}, ${x2} ${y2}`;
      const sel = sameEdge(arrow, selectedArrow);
      const hit = svgEl('path', { d, class: 'hit' });
      hit.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 || spaceDown) return; // middle button and Space still pan
        ev.stopPropagation();
        selectArrow(arrow);
      });
      hit.addEventListener('contextmenu', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        selectArrow(arrow);
        showMenu(ev.clientX, ev.clientY, [{ label: 'Delete', icon: 'trash', danger: true, action: () => removeArrow(arrow) }]);
      });
      edgesSvg.append(svgEl('path', { d, class: sel ? 'arrow sel' : 'arrow', 'marker-end': `url(#${sel ? 'fw-arrowhead-sel' : 'fw-arrowhead'})` }), hit);
    }
  }

  function paint() {
    if (!flow) return;
    const live = new Set(flow.blocks.map(b => b.id));
    for (const [id, node] of nodes) if (!live.has(id)) { node.remove(); nodes.delete(id); }
    if (selectedEdge && !flow.edges.some(e => sameEdge(e, selectedEdge))) selectedEdge = null;
    if (selectedArrow && !arrowsOf(flow).some(a => sameEdge(a, selectedArrow))) selectedArrow = null;
    // Notes and images first: layout() draws the minimap, which includes them.
    notes.render(notesOf(flow), selectedNoteId);
    const imageList = imagesOf(flow);
    if (wantedImageId && imageList.some(i => i.id === wantedImageId)) { selectedImageId = wantedImageId; wantedImageId = null; }
    if (selectedImageId && !imageList.some(i => i.id === selectedImageId)) selectedImageId = null;
    images.render(imageList, selectedImageId);
    // Tab order follows the layout: left to right, then top to bottom.
    const ordered = [...flow.blocks].sort((a, b) => posOf(a).x - posOf(b).x || posOf(a).y - posOf(b).y);
    const current = [...world.querySelectorAll(':scope > .node')].map(n => n.dataset.id);
    const reorder = current.length !== ordered.length || ordered.some((b, i) => b.id !== current[i]);
    for (const b of ordered) {
      const node = nodes.get(b.id) ?? makeNode(b.id);
      paintNode(node, b);
      // Moving a node in the DOM drops its focus, so only reorder when needed.
      if (reorder || !node.isConnected) world.append(node);
    }
    layout();
  }

  function render(nextWs, nextFlow, nextRun, nextAnalysis, nextSelectedId) {
    // A block selected from outside (e.g. a link in the details) replaces a selected edge, so Delete removes the block.
    if (nextSelectedId != null && nextSelectedId !== selectedId) { selectedEdge = null; selectedArrow = null; }
    if (nextSelectedId != null) { selectedNoteId = null; selectedImageId = null; }
    ws = nextWs; flow = nextFlow; run = nextRun; analysis = nextAnalysis ?? new Map(); selectedId = nextSelectedId ?? null;
    for (const [id, p] of pending) {
      const b = flow.blocks.find(x => x.id === id);
      if (!b || (b.x === p.x && b.y === p.y)) pending.delete(id);
    }
    for (const [id, s] of pendingSize) {
      const b = flow.blocks.find(x => x.id === id);
      if (!b || ((b.w ?? null) === s.w && (b.h ?? null) === s.h)) pendingSize.delete(id);
    }
    paint();
    if (!placed && hasContent() && root.clientWidth) fit();
    else applyView();
  }

  // ---------- editing ----------
  const save = patch => Promise.resolve(onChange?.(patch));

  function selectEdge(edge) {
    selectedEdge = edge;
    selectedArrow = null;
    selectedNoteId = null;
    selectedImageId = null;
    onSelect?.(null);
    paint();
    root.focus({ preventScroll: true });
  }

  function selectArrow(arrow) {
    selectedArrow = arrow;
    selectedEdge = null;
    selectedNoteId = null;
    selectedImageId = null;
    onSelect?.(null);
    paint();
    root.focus({ preventScroll: true });
  }

  function removeArrow(arrow) {
    if (sameEdge(arrow, selectedArrow)) selectedArrow = null;
    Promise.resolve(onArrowRemove?.(arrow));
    paint();
  }

  // Puts a new block at (x, y) on the grid, nudged off any block already there, and selects it.
  function placeBlock(make, x, y) {
    if (!flow) return Promise.resolve(null);
    const taken = p => flow.blocks.some(b => b.x === p.x && b.y === p.y);
    const p = { x: snap(x), y: snap(y) };
    while (taken(p)) { p.x += GRID * 2; p.y += GRID * 2; }
    const block = make(p);
    return save({ blocks: [...flow.blocks, block] }).then(res => {
      if (res?.ok === false) return null;
      onSelect?.(block.id);
      return block.id;
    });
  }

  function addBlockAt(requestId, x, y) {
    placeBlock(p => ({ id: newId(), kind: 'request', requestId, x: p.x, y: p.y, outputs: [] }), x, y);
  }

  const centerWorld = () => {
    const [cx, cy] = centerPoint();
    return [(cx - view.x) / view.k - W / 2, (cy - view.y) / view.k - PORT_Y];
  };

  function addRequest(requestId) {
    addBlockAt(requestId, ...centerWorld());
  }

  function addLogic() {
    placeBlock(p => newLogicBlock({ id: newId(), x: p.x, y: p.y }), ...centerWorld()).then(id => { if (id) onLogicAdded?.(id); });
  }

  // ---------- notes ----------
  // Only one thing is selected at a time: a note, an image, an edge, an arrow or a block.
  function selectNote(id) {
    selectedEdge = null;
    selectedArrow = null;
    selectedNoteId = id;
    selectedImageId = null;
    onSelect?.(null);
    paint();
  }

  function selectImage(id) {
    selectedEdge = null;
    selectedArrow = null;
    selectedNoteId = null;
    selectedImageId = id;
    onSelect?.(null);
    paint();
  }

  function addNoteAt(x, y) {
    if (!flow) return;
    const note = newNote({ id: newId(), x: snap(x), y: snap(y) });
    selectedEdge = null;
    selectedArrow = null;
    selectedNoteId = note.id;
    selectedImageId = null;
    notes.edit(note.id); // starts once the note comes back from storage
    onSelect?.(null);
    Promise.resolve(onNoteAdd?.(note));
  }

  // ---------- images ----------
  const centerWorldPoint = () => {
    const [cx, cy] = centerPoint();
    return { x: (cx - view.x) / view.k, y: (cy - view.y) / view.k };
  };

  // Saves the picture first, then adds the block, so a block never points at nothing on this device.
  function addImageRecord(record, image) {
    return imageStore.put({ ...record, createdAt: Date.now(), uploaded: false }).then(() => {
      selectedEdge = null;
      selectedArrow = null;
      selectedNoteId = null;
      wantedImageId = image.id;
      onSelect?.(null);
      return onImageAdd?.(image);
    }).then(res => {
      if (res?.ok !== false) return;
      if (wantedImageId === image.id) wantedImageId = null;
      toast("Couldn't add the image.");
    });
  }

  // Encodes each image file and places them left to right from (x, y), or centred on it when `centred`;
  // the rest are listed in one toast.
  async function addImageFiles(files, x, y, centred = false) {
    if (!flow || !imageStore) return;
    const { images: accepted, rejected } = partitionFiles([...files]);
    const ready = [];
    for (const file of accepted) {
      const name = file.name || 'Untitled';
      let encoded;
      try { encoded = await encodeImage(file); } catch { rejected.push({ name, reason: 'type' }); continue; }
      if (tooBig(encoded.blob.size)) { rejected.push({ name, reason: 'size' }); continue; }
      ready.push({ encoded, size: displaySize(encoded.width, encoded.height) });
    }
    if (centred && ready.length) {
      x -= (ready.reduce((sum, r) => sum + r.size.w, 0) + GRID * (ready.length - 1)) / 2;
      y -= ready[0].size.h / 2;
    }
    let left = x;
    const top = snap(y);
    for (const { encoded, size } of ready) {
      const id = newId();
      try {
        await addImageRecord({ id, ...encoded }, { id, x: snap(left), y: top, ...size });
      } catch (err) {
        toast(`Could not save the image: ${err?.message ?? err}`);
        continue;
      }
      left += size.w + GRID;
    }
    if (rejected.length) toast(rejectMessage(rejected), 6000);
  }

  // Opens the file picker; the images go at (x, y), or the centre of the view.
  function pickImages(x, y) {
    if (!pickFiles) return;
    const at = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
    pickFiles().then(files => {
      if (!files?.length) return;
      const p = at ?? centerWorldPoint();
      addImageFiles(files, p.x, p.y, !at);
    });
  }

  async function duplicateImage(id) {
    const image = imagesOf(flow).find(i => i.id === id);
    if (!image || !imageStore) return;
    try {
      const record = await imageStore.get(id);
      if (!record?.blob) { toast('Image not downloaded yet'); return; }
      const copy = newId();
      await addImageRecord({ id: copy, blob: record.blob, type: record.type, width: record.width, height: record.height },
        { id: copy, x: image.x + 2 * GRID, y: image.y + 2 * GRID, w: image.w, h: image.h });
    } catch (err) {
      toast(`Could not duplicate the image: ${err?.message ?? err}`);
    }
  }

  function addNote() {
    const [cx, cy] = centerPoint();
    addNoteAt((cx - view.x) / view.k - NOTE_SIZE.w / 2, (cy - view.y) / view.k - NOTE_SIZE.h / 2);
  }

  function duplicateBlock(b) {
    placeBlock(p => ({ ...structuredClone(b), id: newId(), x: p.x, y: p.y }), b.x + GRID * 2, b.y + GRID * 2);
  }

  function removeBlock(id) {
    if (!flow) return;
    save({ blocks: flow.blocks.filter(b => b.id !== id), edges: flow.edges.filter(e => e.from !== id && e.to !== id) });
    if (selectedId === id) onSelect?.(null);
  }

  function removeSelection() {
    if (selectedNoteId) {
      const id = selectedNoteId;
      selectedNoteId = null;
      notes.remove(id);
    } else if (selectedImageId) {
      const id = selectedImageId;
      selectedImageId = null;
      images.remove(id);
    } else if (selectedArrow) {
      removeArrow(selectedArrow);
    } else if (selectedEdge) {
      const edge = selectedEdge;
      selectedEdge = null;
      save({ edges: flow.edges.filter(e => !sameEdge(e, edge)) });
      paint();
    } else if (selectedId && flow?.blocks.some(b => b.id === selectedId)) {
      removeBlock(selectedId);
    }
  }

  // To or from an image it adds an arrow, which runs ignore; block to block it adds a run edge.
  function connect(from, to) {
    if (!to) return;
    const imageIds = new Set(imagesOf(flow).map(i => i.id));
    if (imageIds.has(from) || imageIds.has(to)) {
      const arrow = { from, to };
      if (validArrow(flow, arrow, arrowsOf(flow))) Promise.resolve(onArrowAdd?.(arrow));
      return;
    }
    if (from === to || flow.edges.some(e => e.from === from && e.to === to)) return;
    // to → … → from already exists: from → to would close a loop.
    if (upstream(flow, from).has(to)) { toast("Blocks can't connect in a loop."); return; }
    save({ edges: [...flow.edges, { from, to }] });
  }

  function menuFor(b, x, y) {
    const entry = analysis.get(b.id);
    const outdatedIds = flow.blocks.filter(o => {
      const fp = currentFingerprint(o);
      return fp !== null && blockStatus(run, o.id, fp).outdated;
    }).map(o => o.id);
    const changed = envChanged(run, ws.activeEnvId, envVars(ws));
    const from = runFromHere(run, flow, b.id, { envChanged: changed, outdatedIds });
    const items = [{ label: 'Run from here', icon: 'play', disabled: !from.enabled || !onRunFrom, action: () => onRunFrom(b.id) }];
    if (from.enabled && from.warn) items.push({ label: from.warn, disabled: true, className: 'menu-note', action: () => {} });
    if (isLogic(b)) items.push({ label: 'Duplicate', icon: 'copy', action: () => duplicateBlock(b) });
    else items.push({ label: 'Open request', icon: 'edit', disabled: !entry?.request || !onOpenRequest, action: () => onOpenRequest(b.requestId) });
    items.push('sep', { label: 'Delete', icon: 'trash', danger: true, action: () => removeBlock(b.id) });
    showMenu(x, y, items);
  }

  // Follows one pointer until it is released or cancelled; destroy() cancels it too.
  let stopTracking = null;
  function track(e, { move, end }) {
    stopTracking?.(true);
    const pid = e.pointerId;
    const onMove = ev => { if (ev.pointerId === pid) move(ev); };
    const onUp = ev => { if (ev.pointerId === pid) stop(false, ev); };
    const onCancel = ev => { if (ev.pointerId === pid) stop(true, ev); };
    function stop(cancelled, ev) {
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onCancel);
      stopTracking = null;
      end(ev, cancelled);
    }
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onCancel);
    stopTracking = cancelled => stop(cancelled, null);
  }

  // A press on a block: under 4px of travel it selects, otherwise it moves the block.
  function startMove(e, id) {
    const b = flow.blocks.find(x => x.id === id);
    if (!b) return;
    const sx = e.clientX, sy = e.clientY, origin = posOf(b);
    let moved = false;
    track(e, {
      move: ev => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        moved = true;
        drag = { id, x: snap(origin.x + (ev.clientX - sx) / view.k), y: snap(origin.y + (ev.clientY - sy) / view.k) };
        nodes.get(id)?.classList.add('dragging');
        layout();
      },
      end: async (ev, cancelled) => {
        const last = drag;
        drag = null;
        nodes.get(id)?.classList.remove('dragging');
        if (cancelled) { if (last) layout(); return; }
        if (!moved) { selectedEdge = null; selectedArrow = null; selectedImageId = null; onSelect?.(id); return; }
        const { x, y } = last;
        if (x === b.x && y === b.y) { layout(); return; }
        pending.set(id, { x, y });
        paint();
        // Only the position: a whole-array save could undo an edit made to the block meanwhile.
        const res = await Promise.resolve(onBlockChange?.(id, { x, y }));
        if (res?.ok === false) { pending.delete(id); paint(); }
      },
    });
  }

  // Two presses on a grip without moving reset the block's size. The browser's dblclick can't
  // tell: a press repaints the block, so the second click lands on a new grip element.
  let gripTap = null; // { id, at } of the last press on a grip that didn't move

  // A drag on a block's grip resizes it: the width, and the height as a minimum (content never clips).
  function startResize(e, id) {
    const b = flow.blocks.find(x => x.id === id);
    const node = nodes.get(id);
    if (!b || !node) return;
    const sx = e.clientX, sy = e.clientY;
    const origin = { w: widthOf(b), h: node.offsetHeight };
    const before = sizeOf(b);
    let moved = false;
    track(e, {
      move: ev => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        moved = true;
        sizing = { id, ...resizeBlock(origin, (ev.clientX - sx) / view.k, (ev.clientY - sy) / view.k) };
        paintNode(node, b);
        layout();
      },
      end: async (ev, cancelled) => {
        const last = sizing;
        sizing = null;
        if (!cancelled && !moved) {
          const again = gripTap?.id === id && ev.timeStamp - gripTap.at < 400;
          gripTap = again ? null : { id, at: ev.timeStamp };
          if (again) resetSize(id);
          return;
        }
        gripTap = null;
        if (cancelled || !last) { paint(); return; }
        const { w, h } = last;
        if (w === before.w && h === before.h) { paint(); return; }
        pendingSize.set(id, { w, h });
        paint();
        const res = await Promise.resolve(onBlockChange?.(id, { w, h }));
        if (res?.ok === false) { pendingSize.delete(id); paint(); }
      },
    });
  }

  // Back to the default size: 200px wide, height following the content.
  async function resetSize(id) {
    const b = flow?.blocks.find(x => x.id === id);
    if (!b || (b.w == null && b.h == null)) return;
    pendingSize.set(id, { w: null, h: null }); // null, not undefined: the patch goes through JSON
    paint();
    const res = await Promise.resolve(onBlockChange?.(id, { w: null, h: null }));
    if (res?.ok === false) { pendingSize.delete(id); paint(); }
  }

  // Drag from a block's or an image's out-port; dropping on a block or image (its in-port or body) connects them.
  function startConnect(e, from) {
    const b = flow.blocks.find(x => x.id === from);
    const image = b ? null : images.items().find(i => i.id === from);
    if (!b && !image) return;
    const p = b && posOf(b);
    const x1 = b ? p.x + widthOf(b) : image.x + image.w, y1 = b ? p.y + PORT_Y : image.y + image.h / 2;
    const temp = svgEl('path', { class: 'linking' });
    const targetAt = ev => {
      const t = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.canvas .node, .canvas .image-node');
      return t && root.contains(t) ? t : null;
    };
    let over = null; // the image card lit as the drop target
    const light = card => {
      if (card === over) return;
      over?.classList.remove('drop-target');
      over = card;
      over?.classList.add('drop-target');
    };
    root.classList.add('linking');
    track(e, {
      move: ev => {
        const q = toWorld(ev.clientX, ev.clientY), c = Math.max(50, (q.x - x1) / 2);
        temp.setAttribute('d', `M${x1} ${y1} C ${x1 + c} ${y1}, ${q.x - c} ${q.y}, ${q.x} ${q.y}`);
        if (!temp.isConnected) edgesSvg.append(temp);
        const t = targetAt(ev);
        light(t?.matches('.image-node') && t.dataset.id !== from ? t : null);
      },
      end: (ev, cancelled) => {
        temp.remove();
        light(null);
        root.classList.remove('linking');
        if (cancelled) return;
        const target = targetAt(ev);
        if (target) connect(from, target.dataset.id);
      },
    });
  }

  function makeNode(id) {
    const node = el('div', { class: 'node', tabindex: '0', role: 'button', dataset: { id } });
    node.addEventListener('pointerdown', e => {
      if (spaceDown || e.button !== 0) return; // Space + drag pans, even over a block
      e.stopPropagation();
      selectedNoteId = null;
      selectedImageId = null;
      if (e.target.closest('.port.out')) startConnect(e, id);
      else if (e.target.closest('.grip')) startResize(e, id);
      else startMove(e, id);
    });
    node.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); selectedEdge = null; selectedArrow = null; selectedNoteId = null; selectedImageId = null; onSelect?.(id); }
    });
    node.addEventListener('contextmenu', e => {
      e.preventDefault();
      e.stopPropagation();
      const b = flow?.blocks.find(x => x.id === id);
      if (b) menuFor(b, e.clientX, e.clientY);
    });
    // Tab may land on a block outside the view: bring it in instead of scrolling the canvas.
    // A mouse press focuses too, but must not move the view under the pointer.
    node.addEventListener('focus', () => {
      root.scrollLeft = 0; root.scrollTop = 0;
      if (!node.matches(':focus-visible')) return;
      const r = node.getBoundingClientRect(), c = root.getBoundingClientRect();
      if (r.left < c.left || r.right > c.right || r.top < c.top || r.bottom > c.bottom) center(id);
    });
    nodes.set(id, node);
    return node;
  }

  // ---------- pan, zoom and keys ----------
  let pan = null;
  root.addEventListener('pointerdown', e => {
    if (e.target.closest('.zoom, .note-bar, .minimap') || (e.button !== 0 && e.button !== 1)) return;
    if (!spaceDown && e.target.closest('.node, .note, .image-node')) return;
    pan = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false, id: e.pointerId };
    root.setPointerCapture(e.pointerId);
    root.classList.add('drag');
    root.focus({ preventScroll: true });
  });
  root.addEventListener('pointermove', e => {
    if (!pan) return;
    const dx = e.clientX - pan.sx, dy = e.clientY - pan.sy;
    if (!pan.moved && Math.hypot(dx, dy) < 4) return;
    pan.moved = true;
    setView({ ...view, x: pan.vx + dx, y: pan.vy + dy });
  });
  const endPan = e => {
    if (!pan) return;
    const clicked = !pan.moved && e.type === 'pointerup' && !spaceDown;
    pan = null;
    root.classList.remove('drag');
    if (clicked) { selectedEdge = null; selectedArrow = null; selectedNoteId = null; selectedImageId = null; onSelect?.(null); paint(); }
  };
  root.addEventListener('pointerup', endPan);
  root.addEventListener('pointercancel', endPan);
  root.addEventListener('contextmenu', e => {
    if (e.target.closest('.node, .note, .image-node')) return; // those handle their own
    e.preventDefault();
    if (e.target.closest('.zoom') || !flow) return;
    const p = toWorld(e.clientX, e.clientY);
    showMenu(e.clientX, e.clientY, [
      { label: 'Add note', icon: 'plus', action: () => addNoteAt(p.x, p.y) },
      { label: 'Add image', icon: 'image', disabled: !pickFiles, action: () => pickImages(p.x, p.y) },
    ]);
  });

  root.addEventListener('wheel', e => {
    // Long text in the note being edited scrolls by itself.
    const text = e.target.closest('.note.editing .note-body');
    if (text && !e.ctrlKey && !e.metaKey && text.scrollHeight > text.clientHeight) return;
    e.preventDefault();
    const r = root.getBoundingClientRect();
    // Pinch arrives as ctrl+wheel; a mouse wheel moves in big vertical steps; a trackpad scroll pans.
    const wheel = e.deltaMode !== 0 || (Math.abs(e.deltaY) >= 50 && !e.deltaX);
    if (e.ctrlKey || e.metaKey || wheel) {
      const step = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      setView(zoomAt(view, view.k * Math.exp(-step * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top));
    } else {
      setView({ ...view, x: view.x - e.deltaX, y: view.y - e.deltaY });
    }
  }, { passive: false });

  root.addEventListener('keydown', e => {
    if (isEditable(e.target)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomBy(1.25); }
    else if (mod && e.key === '-') { e.preventDefault(); zoomBy(1 / 1.25); }
    else if (mod && e.key === '0') { e.preventDefault(); zoomTo(1); }
    else if (e.shiftKey && e.code === 'Digit1') { e.preventDefault(); fit(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelection(); }
  });
  root.addEventListener('scroll', () => { root.scrollLeft = 0; root.scrollTop = 0; });
  root.addEventListener('pointerenter', () => { hover = true; });
  root.addEventListener('pointerleave', () => { hover = false; pointer = null; });
  root.addEventListener('pointermove', e => { pointer = { x: e.clientX, y: e.clientY }; });
  const onSpace = e => {
    if (e.key !== ' ' || isEditable(e.target)) return;
    const down = e.type === 'keydown';
    if (down && !hover && !root.contains(document.activeElement)) return;
    if (down) e.preventDefault();
    spaceDown = down;
    root.classList.toggle('space', down);
  };
  document.addEventListener('keydown', onSpace);
  document.addEventListener('keyup', onSpace);

  // ⌘V with an image on the clipboard, while the canvas is showing and nothing is being typed in.
  const onPaste = e => {
    if (e.defaultPrevented || !root.isConnected || root.closest('[hidden]') || e.target.closest?.('.dialog-backdrop')) return;
    const files = [...(e.clipboardData?.files ?? [])];
    if (!isCanvasPaste({ editingNote: notes.isEditing(), targetEditable: Boolean(isEditable(e.target)), files })) return;
    e.preventDefault();
    const p = pointer ? toWorld(pointer.x, pointer.y) : centerWorldPoint();
    addImageFiles(files, p.x, p.y, !pointer);
  };
  document.addEventListener('paste', onPaste);

  // Image files dragged from outside the browser.
  const dropzone = el('div', { class: 'dropzone' }, 'Drop images to add them to the flow');
  const hasFiles = e => Boolean(e.dataTransfer?.types.includes('Files'));
  root.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dropzone.isConnected) root.append(dropzone);
  });
  root.addEventListener('dragleave', e => { if (!root.contains(e.relatedTarget)) dropzone.remove(); });
  root.addEventListener('drop', e => {
    dropzone.remove();
    if (!hasFiles(e)) return;
    e.preventDefault();
    const p = toWorld(e.clientX, e.clientY);
    addImageFiles(e.dataTransfer.files, p.x, p.y);
  });

  // Requests dragged from the collection tree.
  root.addEventListener('dragover', e => {
    if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  root.addEventListener('drop', e => {
    const requestId = e.dataTransfer?.getData(DRAG_TYPE);
    if (!requestId) return;
    e.preventDefault();
    const p = toWorld(e.clientX, e.clientY);
    addBlockAt(requestId, p.x - W / 2, p.y - PORT_Y);
  });

  const notes = createNotes({
    world, root, track,
    isPanning: () => spaceDown,
    getZoom: () => view.k,
    onSelect: selectNote,
    onLayout: () => minimap.update(),
    onPatch: (id, patch) => onNoteChange?.(id, patch),
    onRemove: id => onNoteRemove?.(id),
  });
  const images = createImages({
    world, root, track,
    isPanning: () => spaceDown,
    getZoom: () => view.k,
    store: imageStore,
    getSync,
    onSelect: selectImage,
    onLayout: () => layout(), // arrows follow an image while it moves or resizes
    onPatch: (id, patch) => onImageChange?.(id, patch),
    onRemove: id => onImageRemove?.(id),
    onDuplicate: duplicateImage,
    onPortDown: startConnect,
    onSignIn: () => onSignIn?.(),
  });
  const minimap = createMinimap(root, { getScene: scene, onView: next => setView(next) });

  const resize = new ResizeObserver(() => {
    if (!placed && hasContent() && root.clientWidth) fit();
    else { notes.position(); minimap.update(); }
  });
  resize.observe(root);
  applyView();

  return {
    render,
    center,
    fit,
    addRequest,
    addLogic,
    addNote,
    pickImages,
    reloadImages: () => images.reload(),
    destroy() {
      notes.destroy(); // first: it saves text still waiting to be written
      images.destroy();
      stopTracking?.(true);
      resize.disconnect();
      document.removeEventListener('keydown', onSpace);
      document.removeEventListener('keyup', onSpace);
      document.removeEventListener('paste', onPaste);
      if (saveTimer) { clearTimeout(saveTimer); store?.set(viewKey, view); }
      root.remove();
    },
  };
}
