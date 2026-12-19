// What can be done with a captured request: open, save, mock, copy as cURL.

import { el, toast, showMenu, openDialog } from './ui.js';
import { send } from './runtime.js';
import { ensureOrigin } from './permissions.js';
import { setMockOn } from './mock-editor.js';
import { newRequest, children } from '../lib/model.js';
import { matchKey } from '../lib/match.js';
import { changeFor } from '../lib/override-store.js';
import { requestFields, mockFields, requestName, toCurl, eligible, isWebUrl, capturedCollection, findSame, CAPTURED_NAME } from '../lib/capture.js';

// addItem(itemType, parentId, name, fields) -> id|null; openRequest(id, pane) shows a saved request.
export function createCaptureActions({ state, addItem, openRequest, refresh, refreshOrigin }) {
  // Saves the records into one collection (made if `parentId` is empty) and returns the new ids.
  async function save(records, parentId, keepSecrets, withMock) {
    await refresh();
    let target = state.ws.items[parentId];
    if (!target || target.deleted) target = null;
    const into = target?.id ?? await addItem('collection', null, CAPTURED_NAME);
    if (!into) return [];
    const ids = [];
    for (const r of records) {
      const fields = requestFields(r, keepSecrets);
      if (withMock) fields.mock = { ...newRequest().mock, ...mockFields(r, keepSecrets) };
      const id = await addItem('request', into, requestName(r.url), fields);
      if (!id) break;
      ids.push(id);
    }
    await refresh();
    return ids;
  }

  async function open(r) {
    await refresh();
    const into = capturedCollection(state.ws)?.id;
    const same = into && findSame(state.ws, into, requestFields(r, false));
    const [id] = same ? [same.id] : await save([r], into, false, false);
    if (id) openRequest(id, 'response');
  }

  // Must start inside the click: the permission prompt needs the user gesture.
  function allowSite() {
    const origin = state.inspectedOrigin;
    if (!origin || !/^https?:/.test(origin) || state.mockSites.includes(origin)) return Promise.resolve(true);
    return ensureOrigin(origin).then(async access => {
      if (access !== 'granted') return false;
      const res = await send({ type: 'addMockSite', origin });
      if (res?.mockSites) state.mockSites = res.mockSites;
      return true;
    });
  }

  async function mockAll(records, parentId, allowed) {
    const ids = await save(records, parentId, false, true);
    if (!ids.length) return;
    if (!(await allowed)) return toast('Saved, but Fetchwing needs permission for this site before the mock can be turned on.', 6000);
    let on = 0;
    let error = null;
    for (const id of ids) {
      const failed = await setMockOn(id, true, state);
      failed ? error = failed : on++;
    }
    toast(error ?? (on > 1 ? `${on} mocks created and turned on` : 'Mock created and turned on'), error ? 6000 : 2600);
  }

  async function saveDialog(kind, records) {
    const usable = eligible(records, kind);
    if (!usable.length) return;
    await Promise.all([refresh(), refreshOrigin()]);
    const mock = kind === 'mock';
    const captured = capturedCollection(state.ws);
    openDialog((box, close) => {
      const collections = children(state.ws, null);
      const select = el('select', { 'aria-label': 'Collection' },
        collections.map(c => el('option', { value: c.id, selected: c.id === captured?.id }, c.name)),
        el('option', { value: '', selected: !captured }, `New collection "${CAPTURED_NAME}"`));
      const keep = el('input', { type: 'checkbox', class: 'cbx' });
      const skipped = records.length - usable.length;
      const count = `${usable.length} request${usable.length > 1 ? 's' : ''}`;
      box.append(
        el('h2', {}, `${mock ? 'Mock' : 'Save'} ${count}`),
        el('label', { class: 'rows' }, 'Collection', select),
        mock ? '' : el('label', { class: 'cap-keep' }, keep, 'Keep Cookie and Authorization headers'),
        el('p', { class: 'cap-note' }, mock
          ? 'The captured status, headers and body become the mock, and it is turned on.'
          : 'Saved requests sync to Drive if you are signed in, so those headers are left out by default.',
        skipped ? ` ${skipped} skipped.` : ''),
        el('div', { class: 'actions' },
          el('button', { type: 'button', class: 'btn', onclick: close }, 'Cancel'),
          el('button', {
            type: 'button', class: 'btn-primary',
            onclick: () => {
              const allowed = mock ? allowSite() : null;
              close();
              if (mock) return mockAll(usable, select.value, allowed);
              save(usable, select.value, keep.checked, false).then(ids => ids.length && toast(`Saved ${ids.length} request${ids.length > 1 ? 's' : ''}`));
            },
          }, mock ? 'Create mock' : 'Save')));
    });
  }

  async function editMock(r) {
    await refresh();
    const item = state.ws.items[r.mockId];
    if (!item || item.deleted || item.type !== 'request') return toast('That mock was deleted.');
    openRequest(item.id, 'mock');
  }

  async function copyCurl(r) {
    try { await navigator.clipboard.writeText(toCurl(r)); toast('cURL copied'); } catch { toast('Copy failed'); }
  }

  const onAction = (action, records) => {
    if (action === 'open') return open(records[0]);
    if (action === 'editMock') return editMock(records[0]);
    return saveDialog(action, records);
  };

  function onRowMenu(r, x, y, onClose) {
    const web = isWebUrl(r.url);
    showMenu(x, y, [
      { label: 'Open', icon: 'edit', disabled: !web, action: () => open(r) },
      { label: 'Open in new tab', icon: 'newTab', disabled: !web || r.method !== 'GET', action: () => window.open(r.url, '_blank', 'noopener') },
      { label: 'Save', icon: 'collection', disabled: !web, action: () => saveDialog('save', [r]) },
      r.mockId !== null
        ? { label: 'Edit mock', icon: 'mock', action: () => editMock(r) }
        : { label: 'Mock', icon: 'mock', disabled: !eligible([r], 'mock').length, action: () => saveDialog('mock', [r]) },
      { label: 'Copy cURL', icon: 'copy', action: () => copyCurl(r) },
    ], onClose);
  }

  // ---- overrides ----

  const message = async msg => {
    const res = await send(msg);
    if (!res?.ok) toast(res?.error ?? 'Could not change the override.', 5000);
  };
  const needsAccess = () => toast('Fetchwing needs permission for this site to apply your changes.', 6000);

  const onOverride = {
    // `raw` is what was typed, null to undo. Returns why it was refused, or ''.
    set(record, path, raw, byKey) {
      const { method, url, bodyText } = record;
      let value = null;
      if (raw !== null) {
        const change = changeFor(bodyText, state.overrides[matchKey(method, url)]?.changes ?? [], path, raw);
        if (change.error) return change.error;
        value = change.value;
        // Only a key press is a user gesture the permission prompt accepts.
        if (byKey && value !== null) allowSite().then(allowed => allowed || needsAccess());
      }
      message({ type: 'setChange', change: { method, url, path, value } });
      return '';
    },
    removeAll: r => message({ type: 'removeOverride', key: matchKey(r.method, r.url) }),
    allow: () => allowSite().then(allowed => allowed || needsAccess()),
    async mockOff(id) {
      const error = await setMockOn(id, false, state);
      if (error) toast(error, 5000);
    },
  };

  return { onAction, onRowMenu, onOverride };
}
