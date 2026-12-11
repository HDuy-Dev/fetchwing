// The Override tab: the changes to one request's response, and a form to add a field.

import { el, iconButton } from './ui.js';
import { parseJson } from './json-view.js';
import { pathLabel } from '../lib/json-text.js';
import { applyChanges, pathFromInput } from '../lib/override.js';

// A redraw between a mouse press and its release loses the click.
let pointerDown = false;
globalThis.document?.addEventListener('pointerdown', () => { pointerDown = true; }, true);
globalThis.document?.addEventListener('pointerup', () => { pointerDown = false; }, true);
const afterClick = fn => (pointerDown ? document.addEventListener('pointerup', () => setTimeout(fn), { once: true }) : fn());

const valueAt = (value, path) => path.reduce((v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), value);

// `draft` ({ path, value, error }) is the caller's, so a redraw keeps what was typed.
// `onSet(path, raw /* null removes */, byKey)` returns why it was refused, or ''.
export function renderOverridePane(box, { record, changes, locked, draft, onSet }) {
  const server = parseJson(record.bodyText);
  let text = record.bodyText;

  const rows = changes.map(({ path, value }) => {
    const label = pathLabel(path);
    const was = valueAt(server, path);
    const result = applyChanges(text, [{ path, value }]);
    text = result.text;
    const error = el('span', { class: 'field-err', role: 'alert' });
    const input = el('input', { value, disabled: locked, spellcheck: 'false', 'aria-label': `New value for ${label}`, dataset: { focus: `set-${label}` } });
    input.addEventListener('change', () => afterClick(() => {
      error.textContent = onSet(path, input.value, false);
      if (error.textContent) input.value = value; // keeps the last good value
    }));
    const object = was !== null && typeof was === 'object';
    return el('tr', {},
      el('td', { title: label }, label),
      was === undefined
        ? el('td', {}, el('span', { class: 'newtag', title: "Not in the server's response" }, 'NEW'))
        : el('td', { class: 'real', title: 'Value from the server' }, JSON.stringify(was)),
      el('td', {}, input,
        object ? el('span', { class: 'replaces' }, `Replaces ${Array.isArray(was) ? 'a list' : 'an object'}`) : null,
        result.applied ? null : el('span', { class: 'replaces warn' }, 'Not applied: the response no longer has this shape'),
        error),
      el('td', {}, iconButton('trash', `Remove change to ${label}`, () => onSet(path, null, false), { disabled: locked, dataset: { focus: `remove-${label}` } })));
  });

  const error = el('p', { class: 'field-err', role: 'alert' }, draft.error ?? '');
  const field = (name, label, placeholder) => el('input', {
    value: draft[name] ?? '', placeholder, disabled: locked, spellcheck: 'false', 'aria-label': label, dataset: { focus: `add-${name}` },
    oninput: e => { draft[name] = e.target.value; draft.error = error.textContent = ''; },
  });
  const pathInput = field('path', 'Path of the new field', 'user.discount');
  const valueInput = field('value', 'Value of the new field', '15 or "text"');
  const form = el('form', { class: 'ov-add', novalidate: true },
    el('h4', {}, 'Add a field'),
    el('div', { class: 'fields' }, pathInput, valueInput, el('button', { type: 'submit', class: 'btn', disabled: locked, dataset: { focus: 'add' } }, 'Add')),
    error,
    el('p', { class: 'note' }, 'e.g. user.discount or items[0].price'));
  form.addEventListener('submit', e => {
    e.preventDefault();
    const parsed = pathFromInput(pathInput.value);
    draft.error = parsed.ok ? onSet(parsed.path, valueInput.value, true) : parsed.error;
    error.textContent = draft.error;
    if (!draft.error) draft.path = draft.value = pathInput.value = valueInput.value = '';
  });

  box.append(...[
    rows.length
      ? el('table', { class: 'ov-table' },
        el('colgroup', {}, ['width:38%', 'width:24%', '', 'width:32px'].map(style => el('col', { style }))),
        el('thead', {}, el('tr', {}, ['Path', 'From the server', 'The page gets', ''].map(name => el('th', {}, name)))),
        el('tbody', {}, rows))
      : el('p', { class: 'side-empty' }, 'No changes yet'),
    form,
    el('p', { class: 'ov-applies' }, `Applies to ${record.method} ${record.url} until removed, also with DevTools closed.`),
  ]);
}
