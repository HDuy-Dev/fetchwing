// Recording actions shared by Home and Detail: rename, move to folder, delete.
// Each opens a dialog, performs the change, and resolves to what happened or null (cancelled or failed).
import { openRecordingStore } from '../lib/recording-store.js';
import { folderCounts, folderKey, folderList } from '../lib/library.js';
import { el, toast, openDialog } from '../panel/ui.js';

const store = openRecordingStore();

// Tab stops in a dialog: in a radio group only the checked radio (or the first one) takes Tab.
function tabStops(box) {
  return [...box.querySelectorAll('button, input, select, textarea')].filter(n => {
    if (n.disabled || !n.offsetParent) return false;
    if (n.type !== 'radio') return true;
    const group = [...box.querySelectorAll(`input[type="radio"][name="${n.name}"]`)];
    return n.checked || (!group.some(r => r.checked) && group[0] === n);
  });
}

// openDialog plus a focus trap and focus restore. build(box, done) fills the box; done(result) closes it.
export function modal(build, focus) {
  const opener = document.activeElement;
  return new Promise(resolve => {
    let result = null;
    const opened = openDialog((box, close) => {
      box.addEventListener('keydown', e => {
        if (e.key !== 'Tab') return;
        const stops = tabStops(box);
        const first = stops[0], last = stops.at(-1);
        if (!stops.includes(document.activeElement)) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
        else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      });
      build(box, r => { result = r; close(); });
    }, { onClosed: () => { resolve(result); if (opener?.isConnected) opener.focus(); } });
    if (!opened) resolve(null);
    // openDialog focuses the first control; some dialogs want another one.
    else if (focus) focus();
  });
}

const actionsRow = (...kids) => el('div', { class: 'actions' }, ...kids);
const cancelBtn = done => el('button', { type: 'button', class: 'btn', onclick: () => done(null) }, 'Cancel');

// A text field with an inline error under it, cleared as soon as the user types.
export function nameField(label, value, maxlength) {
  const input = el('input', { type: 'text', class: 'fld-in', value, maxlength: String(maxlength), autocomplete: 'off', 'aria-label': label });
  const err = el('p', { class: 'fld-err', role: 'alert' });
  input.addEventListener('input', () => { err.textContent = ''; input.removeAttribute('aria-invalid'); });
  const fail = msg => { err.textContent = msg; input.setAttribute('aria-invalid', 'true'); input.focus(); };
  return { input, err, fail };
}

export function renameDialog(meta) {
  const f = nameField('Name', meta.name, 120);
  return modal((box, done) => {
    const save = async () => {
      const name = f.input.value.trim();
      if (!name) return f.fail("Name can't be empty");
      if (name === meta.name) return done(null);
      try { await store.finish(meta.id, { name }); } catch (err) { return f.fail(`Rename failed: ${err?.message || err}`); }
      toast('Renamed');
      done('renamed');
    };
    f.input.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    box.append(el('h2', {}, 'Rename recording'), f.input, f.err,
      actionsRow(cancelBtn(done), el('button', { type: 'button', class: 'btn-primary', onclick: save }, 'Save')));
  }, () => f.input.select());
}

// folders: the folder store ({ list, add }) from ../lib/folder-store.js.
// `target` is one recording or an array of them (then the radios start unchosen unless they share a folder).
export async function moveDialog(target, folders) {
  const targets = [].concat(target);
  const meta = targets[0];
  const metas = await store.list();
  const names = folderList(await folders.list(), metas);
  const counts = folderCounts(metas, names);
  const folderOf = m => names.find(n => m.folder && folderKey(n) === folderKey(m.folder)) ?? '';
  const same = targets.every(m => folderOf(m) === folderOf(meta));
  const current = same ? folderOf(meta) : null;
  const radio = value => el('input', { type: 'radio', name: 'mv', value, checked: value === current });
  const opts = [['', 'No folder'], ...names.map(n => [n, n])].map(([value, label]) =>
    el('label', { class: 'mv-opt' }, radio(value), el('span', { class: 'mv-name' }, label), value ? el('span', { class: 'cnt' }, String(counts.byFolder[value])) : null));
  const f = nameField('New folder name', '', 40);
  f.input.placeholder = 'Folder name';
  return modal((box, done) => {
    const list = el('div', { class: 'mv-list', role: 'radiogroup', 'aria-label': 'Folder' }, ...opts);
    f.input.addEventListener('input', () => { if (f.input.value.trim()) for (const r of list.querySelectorAll('input')) r.checked = false; });
    list.addEventListener('change', () => { f.input.value = ''; });
    const go = async () => {
      let to;
      if (f.input.value.trim()) {
        const res = await folders.add(f.input.value, metas);
        if (res.ok) to = res.name;
        else if (res.error === 'exists') to = names.find(n => folderKey(n) === folderKey(f.input.value));
        else return f.fail("Name can't be empty");
      } else to = list.querySelector('input:checked')?.value ?? current;
      if (to == null) return f.fail('Pick a folder');
      if (current !== null && folderKey(to) === folderKey(current)) return done(null);
      try { for (const m of targets) await store.finish(m.id, { folder: to || null }); } catch (err) { return f.fail(`Move failed: ${err?.message || err}`); }
      toast(to ? `Moved to ${to}` : 'Removed from folder');
      done('moved');
    };
    f.input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    box.append(el('h2', {}, 'Move to folder'), el('div', { class: 'mv-rec', title: meta.name }, targets.length > 1 ? `${targets.length} recordings` : meta.name), list,
      el('label', { class: 'fld-lbl', for: 'mvNew' }, 'Or create a new folder'), Object.assign(f.input, { id: 'mvNew' }), f.err,
      actionsRow(cancelBtn(done), el('button', { type: 'button', class: 'btn-primary', onclick: go }, 'Move')));
  }, () => document.querySelector('.mv-list input:checked')?.focus());
}

export function deleteDialog(meta) {
  return modal((box, done) => box.append(
    el('h2', {}, 'Delete this recording?'),
    el('p', { class: 'dlg-text' }, `“${meta.name}” will be removed from this browser. This can't be undone.`),
    actionsRow(cancelBtn(done), el('button', { type: 'button', class: 'btn danger-fill', onclick: async e => {
      e.currentTarget.disabled = true;
      // Through the background: it also stops the recording if this one is still running.
      const res = await chrome.runtime.sendMessage({ type: 'deleteRecording', id: meta.id }).catch(err => ({ error: err?.message }));
      if (!res?.ok) { toast(res?.error || 'Could not delete the recording'); return done(null); }
      toast('Recording deleted');
      done('deleted');
    } }, 'Delete'))));
}

// Deletes several recordings after one question; resolves 'deleted' when any went.
export function deleteManyDialog(metas) {
  return modal((box, done) => box.append(
    el('h2', {}, `Delete ${metas.length} recordings?`),
    el('p', { class: 'dlg-text' }, 'They will be removed from this browser. This can\'t be undone.'),
    actionsRow(cancelBtn(done), el('button', { type: 'button', class: 'btn danger-fill', onclick: async e => {
      e.currentTarget.disabled = true;
      let gone = 0;
      for (const m of metas) {
        const res = await chrome.runtime.sendMessage({ type: 'deleteRecording', id: m.id }).catch(() => null);
        if (res?.ok) gone++;
      }
      toast(gone === metas.length ? `${gone} recordings deleted` : `${gone} of ${metas.length} deleted`);
      done(gone ? 'deleted' : null);
    } }, 'Delete all'))));
}
