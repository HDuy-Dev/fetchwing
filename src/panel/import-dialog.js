// The Import dialog: paste cURL / Postman JSON, or drop / choose files.
// run(inputs, targetId) does the writing; inputs are [{ name, result }] with a parseImport result each.
// It resolves to one { ok, message } per input.

import { parseImport, describeImport, MAX_IMPORT_BYTES } from '../lib/postman.js';
import { containerOptions } from '../lib/model.js';
import { el, icon, iconButton, openDialog, toast, hasFiles } from './ui.js';

const SIZE_ERROR = 'File is larger than 10 MB';

export function openImportDialog({ ws, targetId, onTarget, run, initialText = '' }) {
  const backdrop = document.getElementById('dialog');
  const area = el('textarea', { spellcheck: 'false', placeholder: 'Paste a cURL command, a Postman collection / environment JSON, or a Fetchwing backup', 'aria-label': 'cURL command or Postman JSON' });
  const picker = el('input', { type: 'file', multiple: true, accept: '.json,.txt,.sh,.curl,application/json,text/plain', hidden: true });
  const options = containerOptions(ws);
  let target = options.some(o => o.id === targetId) ? targetId : '';
  let staged = []; // files read so far: [{ name, result }]
  let pasted = null; // parseImport of the textarea, for the target picker only
  let rows = null; // result rows once something was run
  let busy = false;
  let depth = 0;
  let removeDrag = () => {};

  openDialog((box, close) => {
    box.classList.add('import-dialog');
    const errEl = el('div', { class: 'err', role: 'alert' });
    const dropEl = el('div', { class: 'imp-drop' });
    const importBtn = el('button', { type: 'button', class: 'btn-primary' });
    const closeBtn = iconButton('x', 'Close', close, { class: 'ibtn imp-close' });

    const hasRequests = () => pasted?.kind === 'requests' || staged.some(s => s.result.kind === 'requests');
    const countRequests = () => [pasted, ...staged.map(s => s.result)].filter(r => r?.kind === 'requests')
      .reduce((n, r) => n + r.items.filter(i => i.type === 'request').length, 0);

    const targetRow = () => {
      const select = el('select', { id: 'impTarget', 'aria-label': 'Add requests to', onchange: () => { target = select.value; onTarget(target); } },
        el('option', { value: '' }, 'Imported (default collection)'),
        options.length ? el('option', { disabled: true }, '──────────') : null,
        options.map(o => el('option', { value: o.id }, `${'   '.repeat(o.depth)}${o.label}`)));
      select.value = target;
      const n = countRequests();
      return el('div', { class: 'imp-target' }, el('label', { for: 'impTarget' }, staged.length ? 'Add requests to' : 'Add to'), select, el('span', { class: 'imp-count' }, `${n} request${n === 1 ? '' : 's'}`));
    };

    const stagedList = () => el('div', { class: 'imp-rows' }, staged.map((s, i) => el('div', {},
      el('span', { class: 'f', title: s.name }, s.name),
      el('span', { class: s.result.error ? 'bad' : 'k' }, s.result.error ?? describeImport(s.result)),
      iconButton('x', `Remove ${s.name}`, () => { staged.splice(i, 1); draw(); }))));

    const resultRows = () => el('div', { class: 'imp-rows', role: 'status' }, rows.map(r => el('div', {},
      el('span', { class: r.ok ? 'ok' : 'bad' }, r.ok ? '✓' : '✕'),
      el('span', { class: 'f', title: r.name }, r.name),
      el('span', { class: r.ok ? 'k' : 'bad' }, r.message))));

    function draw() {
      const nothing = !area.value.trim() && !staged.length;
      const readable = staged.filter(s => !s.result.error).length;
      importBtn.textContent = busy ? 'Importing…' : readable > 1 ? `Import ${readable} files` : 'Import';
      importBtn.disabled = busy || nothing;
      dropEl.replaceChildren(icon('import'), el('div', {},
        el('b', {}, 'Drop files here to import'),
        'Or ', el('button', { type: 'button', class: 'imp-link', onclick: () => picker.click() }, 'select files'),
        el('small', {}, 'Fetchwing backup or Postman file (.json), cURL (.txt, .sh, .curl)')));
      if (rows) {
        box.replaceChildren(el('h2', {}, 'Import'), resultRows(),
          el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn-primary', onclick: close }, 'Done')), closeBtn);
        return;
      }
      box.replaceChildren(...[el('h2', {}, 'Import'),
        staged.length ? stagedList() : null,
        area, errEl, hasRequests() ? targetRow() : null, dropEl, picker,
        el('div', { class: 'actions' },
          el('span', { class: 'hint' }, el('kbd', {}, '⌘'), ' ', el('kbd', {}, 'Enter'), ' to import'),
          el('button', { type: 'button', class: 'btn', onclick: close }, 'Cancel'), importBtn),
        closeBtn].filter(Boolean));
    }

    async function submit() {
      if (busy) return;
      const text = area.value.trim();
      const inputs = [...staged];
      if (text) {
        if (text.length > MAX_IMPORT_BYTES) { errEl.textContent = 'Text is larger than 10 MB'; return; }
        const result = pasted ?? parseImport(text);
        if (result.error) { errEl.textContent = result.error; return; }
        inputs.push({ name: 'Pasted text', result });
      }
      if (!inputs.length) return;
      const valid = inputs.filter(i => !i.result.error);
      busy = true;
      draw();
      let outcomes = [];
      try {
        outcomes = valid.length ? await run(valid, target) : [];
      } catch {
        outcomes = valid.map(() => ({ ok: false, message: 'Import failed' }));
      }
      busy = false;
      let n = 0;
      const all = inputs.map(i => {
        if (i.result.error) return { name: i.name, ok: false, message: i.result.error };
        const o = outcomes[n++];
        return o?.ok
          ? { name: i.name, ok: true, message: [describeImport(i.result), ...i.result.warnings, o.note].filter(Boolean).join(' · ') }
          : { name: i.name, ok: false, message: o?.message ?? 'Import failed' };
      });
      rows = all;
      if (all.every(r => r.ok)) {
        close();
        toast(`Imported ${all.map(r => r.message).join('; ')}`, 5000);
      } else draw();
    }

    async function addFiles(files) {
      if (busy) return;
      for (const file of files) {
        if (file.size > MAX_IMPORT_BYTES) { staged.push({ name: file.name, result: { error: SIZE_ERROR } }); continue; }
        try {
          staged.push({ name: file.name, result: parseImport(await file.text()) });
        } catch {
          staged.push({ name: file.name, result: { error: 'Could not read file' } }); // a folder, or a file the browser can't open
        }
      }
      // Collections and environments need no choice, so they go straight in.
      if (!hasRequests() && !area.value.trim()) submit(); else draw();
    }

    area.addEventListener('input', () => {
      errEl.textContent = '';
      const text = area.value.trim();
      const before = hasRequests();
      pasted = text && text.length <= MAX_IMPORT_BYTES ? parseImport(text) : null;
      if (pasted?.error) pasted = null;
      if (before !== hasRequests()) { draw(); area.focus(); } else importBtn.disabled = busy || (!text && !staged.length);
    });
    area.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); });
    importBtn.addEventListener('click', submit);
    picker.addEventListener('change', () => { const files = [...picker.files]; picker.value = ''; addFiles(files); });

    // The whole backdrop takes drops: a miss would make DevTools open the file instead.
    const over = on => dropEl.classList.toggle('over', on);
    const dragEnter = e => { if (hasFiles(e)) { e.preventDefault(); depth++; over(true); } };
    const dragOver = e => { if (hasFiles(e)) e.preventDefault(); };
    const dragLeave = e => { if (hasFiles(e) && --depth <= 0) { depth = 0; over(false); } };
    const drop = e => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; over(false); if (!rows) addFiles([...e.dataTransfer.files]); };
    const events = { dragenter: dragEnter, dragover: dragOver, dragleave: dragLeave, drop };
    for (const [name, fn] of Object.entries(events)) backdrop.addEventListener(name, fn);
    removeDrag = () => { for (const [name, fn] of Object.entries(events)) backdrop.removeEventListener(name, fn); };

    area.value = initialText;
    if (initialText) {
      pasted = parseImport(initialText);
      if (pasted.error) pasted = null;
    }
    draw();
    if (initialText) area.select();
  }, { onClosed: () => removeDrag() });
}
