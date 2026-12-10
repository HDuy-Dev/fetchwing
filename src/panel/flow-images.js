// Screenshot images on the flow canvas: cards in the world that move, resize with their ratio kept,
// and open at full size in an overlay. The pictures come from the local image store.

import { resizeKeepingRatio } from '../lib/flow-image.js';
import { snap } from '../lib/flow-view.js';
import { el, showMenu } from './ui.js';

const LAYOUT_KEYS = ['x', 'y', 'w', 'h'];

// options: { world, root (unused), track(event, { move, end }), isPanning(), getZoom(), store (openImageStore()),
//            getSync() -> { signedIn, syncing, available }, onSelect(imageId), onLayout(), onPatch(imageId, patch) -> Promise<{ok}>,
//            onRemove(imageId), onDuplicate?(imageId), onPortDown?(event, imageId), onSignIn?() }
export function createImages({ world, track, isPanning, getZoom, store, getSync, onSelect, onLayout, onPatch, onRemove,
  onDuplicate = () => {}, onPortDown = () => {}, onSignIn = () => {} }) {
  const layer = el('div', { class: 'images' });
  world.append(layer);
  const entries = new Map(); // imageId -> entry
  let overlay = null; // { node, onKey, card } while an image is shown at full size

  // ---------- geometry and saving ----------
  // The image as shown: what's stored, plus changes still on their way to storage.
  const geometry = entry => ({ id: entry.id, ...entry.image, ...entry.pending });

  function place(entry) {
    const g = geometry(entry);
    Object.assign(entry.card.style, { left: `${g.x}px`, top: `${g.y}px`, width: `${g.w}px`, height: `${g.h}px` });
    entry.size.textContent = `${g.w} × ${g.h}`;
  }

  function change(entry, patch) {
    entry.pending = { ...entry.pending, ...patch };
    place(entry);
    onLayout();
    Promise.resolve(onPatch(entry.id, patch)).then(res => {
      if (res?.ok !== false) return;
      for (const k of Object.keys(patch)) delete entry.pending[k];
      place(entry);
      onLayout();
    });
  }

  // ---------- the picture ----------
  // state: 'loading' while the store is read, 'ok' with an object URL, 'missing' when this device lacks it.
  function paintBody(entry) {
    let body;
    if (entry.state === 'ok') {
      body = el('img', { class: 'img', src: entry.url, alt: '', draggable: 'false' });
    } else if (entry.state === 'loading') {
      body = el('div', { class: 'image-placeholder' });
    } else {
      const { signedIn, syncing, available } = getSync();
      if (signedIn && syncing) {
        body = el('div', { class: 'image-placeholder' }, el('div', {}, el('div', { class: 'spin', 'aria-hidden': 'true' }), 'Downloading…'));
      } else {
        const note = [];
        if (!signedIn && available) {
          const link = el('a', { href: '#', onclick: e => { e.preventDefault(); onSignIn(); } }, 'Sign in to sync');
          link.addEventListener('pointerdown', e => e.stopPropagation()); // a press on the link must not start a drag
          note.push(el('small', {}, link, ' to load it'));
        }
        body = el('div', { class: 'image-placeholder' }, el('div', {},
          el('span', { class: 'pi', 'aria-hidden': 'true' }, '▣'), 'Image not on this device', ...note));
      }
    }
    entry.body.replaceWith(body);
    entry.body = body;
  }

  function forget(entry) {
    if (entry.url) URL.revokeObjectURL(entry.url);
    entry.url = null;
  }

  // Reads the picture from the store; only the latest read for an entry counts.
  function load(entry) {
    const seq = ++entry.seq;
    Promise.resolve().then(() => store.get(entry.id)).then(record => record?.blob ?? null, () => null).then(blob => {
      if (entry.gone || seq !== entry.seq) return;
      forget(entry);
      if (blob) { entry.url = URL.createObjectURL(blob); entry.state = 'ok'; }
      else entry.state = 'missing';
      paintBody(entry);
    });
  }

  // ---------- overlay ----------
  function closeOverlay() {
    if (!overlay) return;
    const { node, onKey, card } = overlay;
    overlay = null;
    document.removeEventListener('keydown', onKey, true);
    node.remove();
    if (card.isConnected) card.focus({ preventScroll: true });
  }

  function openOverlay(entry) {
    if (entry.state !== 'ok') return;
    closeOverlay();
    const close = el('button', { type: 'button', class: 'close', 'aria-label': 'Close', title: 'Close (Esc)' }, '×');
    const node = el('div', { class: 'image-overlay', role: 'dialog', 'aria-label': 'Image' },
      el('img', { src: entry.url, alt: '' }),
      el('span', { class: 'cap' }, 'Esc or click to close'),
      close);
    node.addEventListener('click', closeOverlay); // any click closes, on the picture too
    node.addEventListener('pointerdown', e => e.stopPropagation());
    node.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); });
    node.addEventListener('wheel', e => { e.preventDefault(); e.stopPropagation(); }, { passive: false });
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeOverlay(); }
      else if (e.key !== 'Tab') e.stopPropagation(); // keep Delete and Enter away from the canvas
    };
    document.addEventListener('keydown', onKey, true);
    overlay = { node, onKey, card: entry.card };
    document.body.append(node); // over the whole panel, outside any stacking context of the canvas
    close.focus({ preventScroll: true });
  }

  // ---------- cards ----------
  // A press moves or resizes the image once it travels 4px; until then it only selects.
  function startDrag(e, entry, resizing) {
    const origin = geometry(entry), zoom = getZoom();
    const ratio = entry.image.w / entry.image.h; // from the flow, so it works while the picture is missing
    const sx = e.clientX, sy = e.clientY, before = entry.pending;
    let moved = false;
    track(e, {
      move: ev => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        moved = true;
        const dx = (ev.clientX - sx) / zoom, dy = (ev.clientY - sy) / zoom;
        let next;
        if (resizing) {
          const size = resizeKeepingRatio(ratio, Math.max(1, origin.w + dx));
          next = { w: Math.round(size.w), h: Math.round(size.h) };
        } else {
          next = { x: snap(origin.x + dx), y: snap(origin.y + dy) };
        }
        entry.pending = { ...before, ...next };
        entry.card.classList.add(resizing ? 'resizing' : 'dragging');
        place(entry);
        onLayout();
      },
      end: (ev, cancelled) => {
        entry.card.classList.remove('dragging', 'resizing');
        if (!moved) return;
        const now = geometry(entry);
        const keys = resizing ? ['w', 'h'] : ['x', 'y'];
        entry.pending = before;
        if (cancelled || keys.every(k => now[k] === origin[k])) { place(entry); onLayout(); return; }
        change(entry, Object.fromEntries(keys.map(k => [k, now[k]])));
      },
    });
  }

  function remove(id) {
    if (!entries.has(id)) return;
    if (overlay?.card === entries.get(id).card) closeOverlay();
    onRemove(id);
  }

  const has = id => entries.get(id)?.state === 'ok';

  function makeEntry(image) {
    const grip = el('span', { class: 'grip', title: 'Drag to resize', 'aria-hidden': 'true' });
    const size = el('span', { class: 'size', 'aria-hidden': 'true' });
    const body = el('div', { class: 'image-placeholder' });
    const card = el('div', { class: 'image-node', tabindex: '0', role: 'button', 'aria-label': 'Image', dataset: { id: image.id } },
      body,
      el('span', { class: 'port in', 'aria-hidden': 'true' }),
      el('span', { class: 'port out', title: 'Drag to point an arrow at a block or image', 'aria-hidden': 'true' }),
      grip, size);
    const entry = { id: image.id, image, card, body, size, pending: {}, state: 'loading', url: null, seq: 0, gone: false };
    const { id } = entry;

    card.addEventListener('pointerdown', e => {
      if (isPanning() || e.button !== 0) return; // Space + drag and middle drag pan, even over an image
      e.stopPropagation();
      e.preventDefault();
      card.focus({ preventScroll: true });
      onSelect(id);
      if (e.target === grip) startDrag(e, entry, true);
      else if (e.target.closest('.port.out')) onPortDown(e, id);
      else startDrag(e, entry, false);
    });
    card.addEventListener('dblclick', e => {
      e.stopPropagation();
      if (e.target !== grip && !e.target.closest('.port, a')) openOverlay(entry);
    });
    card.addEventListener('keydown', e => {
      if (e.target !== card) return;
      if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onSelect(id); openOverlay(entry); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); remove(id); }
    });
    card.addEventListener('contextmenu', e => {
      e.preventDefault();
      e.stopPropagation();
      onSelect(id);
      const local = has(id);
      showMenu(e.clientX, e.clientY, [
        { label: 'Duplicate', icon: 'copy', disabled: !local, title: local ? undefined : 'Image not downloaded yet', action: () => onDuplicate(id) },
        'sep',
        { label: 'Delete', icon: 'trash', danger: true, action: () => remove(id) },
      ]);
    });
    entries.set(id, entry);
    layer.append(card);
    load(entry);
    return entry;
  }

  function dispose(entry) {
    entry.gone = true;
    if (overlay?.card === entry.card) closeOverlay();
    forget(entry);
    entry.card.remove();
    entries.delete(entry.id);
  }

  function select(id) {
    for (const entry of entries.values()) entry.card.classList.toggle('sel', entry.id === id);
  }

  function render(list, selectedId) {
    const live = new Set(list.map(i => i.id));
    for (const entry of [...entries.values()]) if (!live.has(entry.id)) dispose(entry);
    for (const image of list) {
      const entry = entries.get(image.id) ?? makeEntry(image);
      entry.image = image;
      for (const k of LAYOUT_KEYS) if (entry.pending[k] === image[k]) delete entry.pending[k];
      place(entry);
    }
    select(selectedId);
  }

  // Pictures that weren't here may have arrived, and the sign-in state may have changed.
  function reload() {
    for (const entry of entries.values()) {
      if (entry.state === 'ok') continue;
      if (entry.state === 'missing') paintBody(entry);
      load(entry);
    }
  }

  return {
    render,
    position() {}, // nothing is pinned to screen units yet; kept for the same shape as notes
    items: () => [...entries.values()].map(geometry),
    select,
    remove,
    reload,
    has,
    destroy() {
      closeOverlay();
      for (const entry of [...entries.values()]) dispose(entry);
      layer.remove();
    },
  };
}
