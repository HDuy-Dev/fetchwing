// Free-standing notes on the flow canvas: cards in the world, each with its own rich-text editor,
// and one formatting toolbar for the note being edited.

import { Editor, StarterKit, TextStyle, Color, FontSize } from '../vendor/tiptap.js';
import { NOTE_COLORS, NOTE_SIZES, TEXT_COLORS, NOTE_MIN, sanitizeDoc, createDocSync } from '../lib/flow-note.js';
import { snap } from '../lib/flow-view.js';
import { el, showMenu } from './ui.js';

const SAVE_MS = 500;
const LAYOUT_KEYS = ['x', 'y', 'w', 'h', 'color'];
const COLOR_NAMES = ['Red', 'Orange', 'Green', 'Blue', 'Purple', 'Pink'];

const extensions = () => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    blockquote: false, bulletList: false, orderedList: false, listItem: false, listKeymap: false,
    code: false, codeBlock: false, strike: false, underline: false, link: false,
    horizontalRule: false, trailingNode: false,
  }),
  TextStyle, Color, FontSize,
];

// options: { world, root, track(event, { move, end }), isPanning(), onSelect(noteId), onLayout(),
//            onPatch(noteId, patch) -> Promise<{ok}>, onRemove(noteId) }
export function createNotes({ world, root, track, isPanning, getZoom, onSelect, onLayout, onPatch, onRemove }) {
  const layer = el('div', { class: 'notes' });
  world.append(layer);
  const entries = new Map(); // noteId -> entry
  let editing = null; // the entry being edited
  let wanted = null; // a new note to edit as soon as it arrives from storage

  // ---------- toolbar ----------
  const run = fn => { if (editing) fn(editing.editor.chain().focus(null, { scrollIntoView: false })).run(); };
  const barButton = (cls, label, content, action) => el('button', { type: 'button', class: cls, title: label, 'aria-label': label, onclick: action }, content);
  const bold = barButton('nb-b', 'Bold (⌘B)', 'B', () => run(c => c.toggleBold()));
  const italic = barButton('nb-i', 'Italic (⌘I)', 'I', () => run(c => c.toggleItalic()));
  const heading = el('select', { 'aria-label': 'Text style', onchange: () => {
    const level = Number(heading.value);
    run(c => level ? c.setHeading({ level }) : c.setParagraph());
  } }, el('option', { value: '0' }, 'Text'), [1, 2, 3].map(n => el('option', { value: String(n) }, `Title ${n}`)));
  const size = el('select', { 'aria-label': 'Font size', onchange: () => {
    const value = size.value;
    run(c => value ? c.setFontSize(value) : c.unsetFontSize());
  } }, el('option', { value: '' }, 'Size'), NOTE_SIZES.map(n => el('option', { value: `${n}px` }, `${n}px`)));
  const inks = [null, ...TEXT_COLORS].map((color, i) => {
    const b = barButton('ink', color ? `${COLOR_NAMES[i - 1]} text` : 'Default text colour', null,
      () => run(c => color ? c.setColor(color) : c.unsetColor()));
    b.dataset.color = color ?? '';
    if (color) b.style.background = color;
    return b;
  });
  const papers = NOTE_COLORS.map(color => {
    const b = barButton(`paper paper-${color}`, `${color[0].toUpperCase()}${color.slice(1)} paper`, null,
      () => { if (editing) change(editing, { color }); syncBar(); });
    b.dataset.paper = color;
    return b;
  });
  const sep = () => el('span', { class: 'nb-sep', 'aria-hidden': 'true' });
  const bar = el('div', { class: 'note-bar', role: 'toolbar', 'aria-label': 'Note formatting', hidden: true },
    bold, italic, sep(), heading, size, sep(), inks, sep(), papers);
  root.append(bar);

  // Pressing a button must not take the selection away from the text.
  bar.addEventListener('mousedown', e => { if (!e.target.closest('select')) e.preventDefault(); });
  bar.addEventListener('pointerdown', e => e.stopPropagation());
  bar.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); });
  bar.addEventListener('keydown', e => {
    e.stopPropagation(); // the canvas would take Delete, Backspace and Space for itself
    if (e.key === 'Escape') { e.preventDefault(); leave(); }
  });

  const pressed = (button, on) => { button.classList.toggle('on', on); button.setAttribute('aria-pressed', String(on)); };

  function syncBar() {
    if (!editing) return;
    const { editor } = editing;
    pressed(bold, editor.isActive('bold'));
    pressed(italic, editor.isActive('italic'));
    heading.value = String([1, 2, 3].find(level => editor.isActive('heading', { level })) ?? 0);
    const style = editor.getAttributes('textStyle');
    size.value = NOTE_SIZES.some(n => `${n}px` === style.fontSize) ? style.fontSize : '';
    for (const b of inks) pressed(b, b.dataset.color === (style.color ?? ''));
    for (const b of papers) pressed(b, b.dataset.paper === geometry(editing).color);
  }

  // Keeps the toolbar by its note, in screen units so zoom doesn't scale it.
  function position() {
    if (!editing) return;
    const card = editing.card.getBoundingClientRect(), box = root.getBoundingClientRect();
    const clamp = (n, max) => Math.max(4, Math.min(n, max - 4));
    let top = card.top - box.top - bar.offsetHeight - 6;
    if (top < 4) top = card.bottom - box.top + 6;
    bar.style.left = `${clamp(card.left - box.left, box.width - bar.offsetWidth)}px`;
    bar.style.top = `${clamp(top, box.height - bar.offsetHeight)}px`;
  }

  // ---------- geometry and saving ----------
  // The note as shown: what's stored, plus changes still on their way to storage.
  const geometry = entry => ({ ...entry.note, ...entry.pending });

  function place(entry) {
    const g = geometry(entry);
    Object.assign(entry.card.style, { left: `${g.x}px`, top: `${g.y}px`, width: `${g.w}px`, height: `${g.h}px` });
    for (const c of NOTE_COLORS) entry.card.classList.toggle(`paper-${c}`, c === g.color);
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

  function flush(entry) {
    clearTimeout(entry.timer);
    if (!entry.dirty) return;
    entry.dirty = false;
    const doc = sanitizeDoc(entry.editor.getJSON());
    const saved = JSON.stringify(doc);
    entry.sync.sent(saved);
    Promise.resolve(onPatch(entry.id, { doc })).then(res => {
      if (res?.ok !== false) return;
      entry.sync.failed(saved);
      entry.dirty = true;
    });
  }

  const flushAll = () => { for (const entry of entries.values()) flush(entry); };

  // ---------- editing ----------
  function edit(id) {
    const entry = entries.get(id);
    if (!entry) { wanted = id; return; }
    wanted = null;
    if (editing === entry) return;
    stopEditing();
    editing = entry;
    entry.card.classList.add('editing');
    entry.editor.setEditable(true, false);
    // Focus now: Tiptap's focus command waits a frame, and a key pressed in between
    // (Backspace) would reach the card and the canvas instead of the text.
    // view.focus() also puts the caret on screen where the editor's selection is.
    entry.editor.commands.setTextSelection(entry.editor.state.doc.content.size);
    entry.editor.view.focus();
    bar.hidden = false;
    syncBar();
    position();
  }

  function stopEditing() {
    const entry = editing;
    if (!entry) return;
    editing = null;
    bar.hidden = true;
    flush(entry);
    entry.card.classList.remove('editing');
    entry.editor.setEditable(false, false);
    entry.editor.view.dom.blur();
    getSelection()?.removeAllRanges();
    // Show exactly what was saved (pasted styles the note can't keep are gone).
    const saved = sanitizeDoc(entry.editor.getJSON());
    if (JSON.stringify(saved) !== JSON.stringify(entry.editor.getJSON())) entry.editor.commands.setContent(saved, { emitUpdate: false });
  }

  // Leaving with the keyboard keeps the note focused, so Delete and Enter still work.
  function leave() {
    const entry = editing;
    stopEditing();
    entry?.card.focus({ preventScroll: true });
  }

  // Tabbing away ends editing and drops the selection, so a later Delete or Backspace
  // can't remove the note that was being typed in.
  function leaveIfFocusMoved(e) {
    const next = e.relatedTarget;
    if (!editing || !next || editing.card.contains(next) || bar.contains(next)) return;
    stopEditing();
    onSelect(null);
  }
  bar.addEventListener('focusout', leaveIfFocusMoved);

  const onOutside = e => {
    if (editing && !editing.card.contains(e.target) && !bar.contains(e.target)) stopEditing();
  };
  document.addEventListener('pointerdown', onOutside, true);
  addEventListener('pagehide', flushAll);

  function remove(id) {
    const entry = entries.get(id);
    if (!entry) return;
    if (editing === entry) stopEditing();
    clearTimeout(entry.timer);
    entry.dirty = false;
    onRemove(id);
  }

  // ---------- cards ----------
  // A press moves or resizes the note once it travels 4px; until then it only selects.
  function startDrag(e, entry, resizing) {
    const origin = geometry(entry), zoom = getZoom();
    const sx = e.clientX, sy = e.clientY, before = entry.pending;
    let moved = false;
    track(e, {
      move: ev => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        moved = true;
        const dx = (ev.clientX - sx) / zoom, dy = (ev.clientY - sy) / zoom;
        entry.pending = { ...before, ...(resizing
          ? { w: Math.max(NOTE_MIN.w, snap(origin.w + dx)), h: Math.max(NOTE_MIN.h, snap(origin.h + dy)) }
          : { x: snap(origin.x + dx), y: snap(origin.y + dy) }) };
        entry.card.classList.add('dragging');
        place(entry);
        onLayout();
      },
      end: (ev, cancelled) => {
        entry.card.classList.remove('dragging');
        if (!moved) return;
        const now = geometry(entry);
        const keys = resizing ? ['w', 'h'] : ['x', 'y'];
        entry.pending = before;
        if (cancelled || keys.every(k => now[k] === origin[k])) { place(entry); onLayout(); return; }
        change(entry, Object.fromEntries(keys.map(k => [k, now[k]])));
        position();
      },
    });
  }

  function makeEntry(note) {
    const body = el('div', { class: 'note-body' });
    const grip = el('span', { class: 'note-grip', title: 'Drag to resize', 'aria-hidden': 'true' });
    const card = el('div', { class: 'note', tabindex: '0', role: 'group', 'aria-label': 'Note. Press Enter to edit.', dataset: { id: note.id } }, body, grip);
    const entry = { id: note.id, note, card, pending: {}, dirty: false, timer: null, sync: createDocSync(JSON.stringify(note.doc)) };
    entry.editor = new Editor({
      element: body,
      extensions: extensions(),
      content: note.doc,
      editable: false,
      onUpdate: () => {
        entry.dirty = true;
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => flush(entry), SAVE_MS);
      },
      onTransaction: () => { if (editing === entry) syncBar(); },
    });

    card.addEventListener('pointerdown', e => {
      if (isPanning() || e.button !== 0) return; // Space + drag and middle drag pan, even over a note
      e.stopPropagation();
      if (e.target === grip) { e.preventDefault(); onSelect(note.id); startDrag(e, entry, true); return; }
      if (editing === entry) return; // the press belongs to the text
      e.preventDefault();
      card.focus({ preventScroll: true });
      onSelect(note.id);
      startDrag(e, entry, false);
    });
    card.addEventListener('dblclick', e => {
      e.stopPropagation();
      if (e.target !== grip) edit(note.id);
    });
    card.addEventListener('keydown', e => {
      if (editing === entry) {
        // Keys meant for the text must never delete the note.
        if (e.key === 'Delete' || e.key === 'Backspace') e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); leave(); }
      } else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        onSelect(note.id);
        edit(note.id);
      }
    });
    card.addEventListener('focusout', e => { if (editing === entry) leaveIfFocusMoved(e); });
    card.addEventListener('contextmenu', e => {
      e.stopPropagation();
      if (editing === entry) return; // keep the browser's spelling and paste menu
      e.preventDefault();
      onSelect(note.id);
      showMenu(e.clientX, e.clientY, [
        { label: 'Edit', icon: 'edit', action: () => edit(note.id) },
        { label: 'Delete', icon: 'trash', danger: true, action: () => remove(note.id) },
      ]);
    });
    entries.set(note.id, entry);
    layer.append(card);
    return entry;
  }

  function dispose(entry) {
    clearTimeout(entry.timer);
    entry.editor.destroy();
    entry.card.remove();
    entries.delete(entry.id);
  }

  function render(list, selectedId) {
    const live = new Set(list.map(n => n.id));
    for (const entry of [...entries.values()]) {
      if (live.has(entry.id)) continue;
      if (editing === entry) { editing = null; bar.hidden = true; }
      dispose(entry);
    }
    for (const note of list) {
      const entry = entries.get(note.id) ?? makeEntry(note);
      entry.note = note;
      for (const k of LAYOUT_KEYS) if (entry.pending[k] === note[k]) delete entry.pending[k];
      // Text being typed or not yet saved wins over storage.
      if (entry.sync.incoming(JSON.stringify(note.doc), editing === entry || entry.dirty)) {
        entry.editor.commands.setContent(note.doc, { emitUpdate: false });
      }
      place(entry);
      entry.card.classList.toggle('sel', note.id === selectedId);
    }
    if (wanted && entries.has(wanted)) edit(wanted);
    syncBar();
    position();
  }

  return {
    render,
    position,
    edit,
    stopEditing,
    remove,
    items: () => [...entries.values()].map(geometry),
    destroy() {
      stopEditing();
      flushAll();
      document.removeEventListener('pointerdown', onOutside, true);
      removeEventListener('pagehide', flushAll);
      for (const entry of [...entries.values()]) dispose(entry);
      bar.remove();
      layer.remove();
    },
  };
}
