// Recordings Home: folders sidebar, search and a grid of recording cards.
import { filterRecordings, folderCounts, folderKey, folderList, relativeDate, sourceLabel, thumbStyle } from '../lib/library.js';
import { el, icon, iconButton, showMenu } from '../panel/ui.js';
import { modal, nameField, renameDialog, moveDialog, deleteDialog } from './actions.js';

const clock = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

// back(metas) -> { id, label, go } | null: the recording Detail was showing before Home, if it still exists.
export function mountHome({ store, folders, onOpen, onNew, back = () => null }) {
  const root = document.getElementById('home');
  let metas = [];
  let names = [];
  let folder = null; // null = All recordings
  let loading = true;

  const q = el('input', { type: 'search', placeholder: 'Search all recordings', 'aria-label': 'Search all recordings', oninput: () => render() });
  const backBtn = el('button', { type: 'button', class: 'h-back', hidden: true }, icon('arrowLeft'));
  const title = el('h1');
  const note = el('p', { class: 'h-note', hidden: true });
  const grid = el('div', { class: 'h-grid' });
  const none = el('div', { class: 'h-empty', hidden: true });
  const allBtn = el('button', { type: 'button', class: 'h-item', onclick: () => pick(null) }, icon('layers'), el('span', { class: 'h-name' }, 'All recordings'), el('span', { class: 'cnt' }));
  const folderNav = el('nav', { class: 'h-nav h-folders', 'aria-label': 'Folders' });
  const newBtn = el('button', { type: 'button', class: 'btn-primary', onclick: () => newRecording() }, icon('plus'), 'New recording');

  root.replaceChildren(
    el('aside', { class: 'h-side', 'aria-label': 'Library' },
      el('div', { class: 'h-brand' }, el('span', { class: 'mark' }, icon('logo')), 'Fetchwing'),
      el('nav', { class: 'h-nav', 'aria-label': 'Library' }, allBtn),
      el('div', { class: 'h-sec' }, 'Folders', iconButton('plus', 'New folder', () => newFolder())),
      folderNav),
    el('main', { class: 'h-main' },
      el('header', { class: 'h-top' }, backBtn, title, el('span', { class: 'grow' }),
        el('label', { class: 'h-search' }, icon('search'), q, el('span', { class: 'kbd' }, isMac ? '⌘ K' : 'Ctrl K')),
        iconButton('import', 'Import recording (.fwrec)', () => document.getElementById('importFile').click()),
        newBtn),
      el('div', { class: 'h-content' }, note, grid, none)));

  const onKey = e => {
    if (root.hidden || document.querySelector('#dialog:not([hidden]), [role="menu"]:not([hidden])') || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return;
    e.preventDefault();
    q.focus();
    q.select();
  };
  document.addEventListener('keydown', onKey);

  function pick(f) {
    folder = f;
    q.value = '';
    render();
  }

  const folderOf = m => names.find(n => m.folder && folderKey(n) === folderKey(m.folder)) ?? null;

  function card(m, showFolder) {
    const { hue, initial } = thumbStyle(m.origin);
    const d = m.endedAt ? m.endedAt - m.startedAt : undefined;
    const f = showFolder && folderOf(m);
    const kebab = el('button', { type: 'button', class: 'h-kebab', 'aria-label': `Actions for ${m.name}`, title: 'More actions', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
      onclick: () => { const r = kebab.getBoundingClientRect(); openMenu(m, kebab, r.right - 190, r.bottom + 4); } }, icon('dots'));
    const open = el('button', { type: 'button', class: 'h-card', title: m.name, onclick: () => onOpen(m.id),
      oncontextmenu: e => { e.preventDefault(); openMenu(m, kebab, e.clientX, e.clientY); } },
    el('div', { class: 'h-thumb', style: `--h:${hue}` }, el('span', { class: 'h-initial', 'aria-hidden': 'true' }, initial),
      d === undefined ? null : el('span', { class: 'h-dur' }, icon('play'), clock(d))),
    el('div', { class: 'h-meta' }, el('span', { class: 'h-title' }, m.name), el('span', { class: 'h-date' }, relativeDate(m.startedAt))),
    el('div', { class: 'h-sub' }, `${f ? `${f} · ` : ''}${sourceLabel(m)}`));
    return el('div', { class: 'h-cw', dataset: { id: m.id } }, open, kebab);
  }

  function openMenu(m, kebab, x, y) {
    kebab.setAttribute('aria-expanded', 'true');
    // The dialog gives focus back to the ⋯ button it was opened from.
    const run = fn => () => { kebab.focus(); act(m.id, fn()); };
    showMenu(x, y, [
      { label: 'Rename', icon: 'edit', action: run(() => renameDialog(m)) },
      { label: 'Move to folder…', icon: 'folder', action: run(() => moveDialog(m, folders)) },
      'sep',
      { label: 'Delete', icon: 'trash', danger: true, action: run(() => deleteDialog(m)) },
    ], () => kebab.setAttribute('aria-expanded', 'false'));
  }

  async function act(id, pending) {
    if (!(await pending)) return;
    await refresh();
    (root.querySelector(`.h-cw[data-id="${CSS.escape(id)}"] .h-kebab`) ?? q).focus();
  }

  function newFolder() {
    const f = nameField('Folder name', '', 40);
    f.input.placeholder = 'Folder name';
    modal((box, done) => {
      const create = async () => {
        const res = await folders.add(f.input.value, metas);
        if (!res.ok) return f.fail(res.error === 'empty' ? "Name can't be empty" : 'A folder with this name already exists');
        done(res.name);
      };
      f.input.addEventListener('keydown', e => { if (e.key === 'Enter') create(); });
      box.append(el('h2', {}, 'New folder'), f.input, f.err,
        el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn', onclick: () => done(null) }, 'Cancel'),
          el('button', { type: 'button', class: 'btn-primary', onclick: create }, 'Create')));
    }).then(async name => {
      if (!name) return;
      folder = name;
      q.value = '';
      await refresh();
      folderNav.querySelector('[aria-current="true"]')?.focus();
    });
  }

  function newRecording() {
    let source = 'desktop'; // a tab recording starts from the toolbar popup, so only Desktop is startable here
    const opt = (value, ico, label, text, off) => el('button', { type: 'button', class: 'nr-opt', 'aria-pressed': String(value === source), dataset: { src: value }, disabled: off || null, 'aria-describedby': off ? 'nrTabHint' : null,
      onclick: e => { source = value; for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); } },
    icon(ico), el('b', {}, label), el('span', {}, text));
    const select = el('select', { class: 'nr-sel', id: 'saveTo' }, el('option', { value: '' }, 'No folder'),
      ...names.map(n => el('option', { value: n, selected: n === folder }, n)));
    modal((box, done) => box.append(
      el('h2', {}, 'New recording'),
      el('p', { class: 'dlg-text' }, 'Record a screen, window or tab as a video.'),
      el('div', { class: 'nr-opts' }, opt('tab', 'browserTab', 'This tab', 'Page, clicks, requests and console', true), opt('desktop', 'desktop', 'Desktop', 'You pick it next, then a 3 second countdown starts')),
      el('p', { class: 'nr-hint', id: 'nrTabHint' }, 'Start it from the Fetchwing popup on the page'),
      names.length ? el('div', { class: 'nr-row' }, el('label', { for: 'saveTo' }, 'Save to'), select) : null,
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn', onclick: () => done(null) }, 'Cancel'),
        el('button', { type: 'button', class: 'btn-primary', onclick: () => done(source) }, 'Start recording')),
    )).then(src => { if (src) onNew(src, select.value || null); });
  }

  function render() {
    const query = q.value.trim();
    const counts = folderCounts(metas, names);
    allBtn.querySelector('.cnt').textContent = loading ? '' : String(counts.all);
    allBtn.setAttribute('aria-current', String(!query && folder === null));
    folderNav.replaceChildren(...(names.length
      ? names.map(n => el('button', { type: 'button', class: 'h-item', 'aria-current': String(!query && n === folder), onclick: () => pick(n) },
        icon('folder'), el('span', { class: 'h-name', title: n }, n), el('span', { class: 'cnt' }, String(counts.byFolder[n]))))
      : [el('p', { class: 'h-nofold' }, 'No folders yet. Folders keep related recordings together.'),
        el('button', { type: 'button', class: 'btn btn-small h-mkf', onclick: () => newFolder() }, 'Create folder')]));

    const list = filterRecordings(metas, { folder, query });
    title.textContent = query ? 'Search results' : folder ?? 'All recordings';
    note.hidden = !query;
    note.textContent = `${list.length} result${list.length === 1 ? '' : 's'} for “${query}” across all folders`;
    grid.replaceChildren(...(loading
      ? Array.from({ length: 8 }, () => el('div', { 'aria-hidden': 'true' }, el('div', { class: 'h-sk' }), el('div', { class: 'h-skl' })))
      : list.map(m => card(m, Boolean(query) || folder === null))));
    grid.setAttribute('aria-busy', String(loading));
    none.hidden = loading || list.length > 0;
    none.replaceChildren(
      el('p', {}, query ? `No recordings match “${query}”` : !metas.length ? 'No recordings yet' : 'This folder is empty'),
      query ? null : el('button', { type: 'button', class: 'btn-primary', onclick: () => newRecording() }, icon('plus'), 'New recording'));

    const b = back(metas);
    backBtn.hidden = !b;
    if (b) Object.assign(backBtn, { title: b.label, onclick: b.go }).setAttribute('aria-label', b.label);
  }

  async function refresh() {
    const [list, stored] = await Promise.all([store.list(), folders.list()]);
    metas = list;
    names = folderList(stored, metas);
    // A folder known only from its recordings is gone once they all move out: fall back to All.
    if (folder !== null && !names.includes(folder)) folder = null;
    loading = false;
    render();
  }

  render();
  return {
    refresh,
    // For Detail's header: the same dialog, with the folder list read fresh.
    async newRecording() { await refresh(); newRecording(); },
    focusSearch() { q.focus(); q.select(); },
    destroy() {
      document.removeEventListener('keydown', onKey);
      root.textContent = '';
    },
  };
}
