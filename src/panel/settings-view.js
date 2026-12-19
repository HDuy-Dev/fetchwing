// Settings dialog: account and theme, request options, backup, shortcuts, about.

import { el, icon, openDialog } from './ui.js';

const TABS = [['general', 'General'], ['requests', 'Requests'], ['data', 'Data'], ['keys', 'Shortcuts'], ['about', 'About']];
const TONES = { ok: 'ok', syncing: 'busy', signin: 'warn', drive: 'warn', confirm: 'warn', error: 'err' };
const TIMEOUTS = [[0, 'No limit'], [10_000, '10 seconds'], [30_000, '30 seconds'], [120_000, '2 minutes']];

let drawSync = null;
export const refreshSettingsSync = () => drawSync?.();

function statusText(state, label) {
  if (state.state === 'off') return 'Your data stays on this device';
  const text = label.replace(/^Sync: /, '');
  return text[0].toUpperCase() + text.slice(1) + (state.state === 'error' ? '. Retries automatically' : '');
}

const item = (title, note, control, tag = 'div') => el(tag, { class: 'set-item' },
  el('div', {}, el('div', {}, title), note && el('div', { class: 'hint' }, note)), control);
const button = (label, onclick, className = 'btn') => el('button', { type: 'button', class: className, onclick }, label);

export function openSettings(state, { sync, theme, onExport, onImport, onClear }) {
  openDialog((box, close) => {
    const manifest = chrome.runtime.getManifest();
    const mod = navigator.platform.includes('Mac') ? '⌘' : 'Ctrl';

    const account = el('div', { class: 'set-account' });
    drawSync = () => {
      const { email } = state.sync;
      account.replaceChildren(
        el('span', { class: 'set-avatar', 'aria-hidden': 'true' }, email ? email[0].toUpperCase() : '?'),
        el('div', { class: 'who' },
          el('b', {}, email ?? 'Not signed in'),
          el('div', { class: `set-status ${TONES[state.sync.state] ?? ''}`, role: 'status' }, el('i'), statusText(state.sync, sync.label()))),
        el('div', { class: 'set-actions' }, sync.actions().map(a => el('button', { type: 'button', class: 'btn', onclick: a.action }, icon(a.icon), a.label))),
      );
    };

    const themes = el('div', { class: 'seg', role: 'group', 'aria-label': 'Theme' });
    const drawTheme = () => themes.replaceChildren(...[['auto', 'Auto'], ['dark', 'Dark'], ['light', 'Light']].map(([mode, label]) => el('button', {
      type: 'button', 'aria-pressed': String(theme.get() === mode),
      onclick: () => { theme.set(mode); drawTheme(); themes.querySelector('[aria-pressed="true"]').focus(); },
    }, label)));

    const timeout = el('select', { class: 'set-select', onchange: () => chrome.storage.local.set({ timeoutMs: Number(timeout.value) }) },
      TIMEOUTS.map(([ms, label]) => el('option', { value: String(ms) }, label)));
    chrome.storage.local.get('timeoutMs').then(({ timeoutMs }) => { timeout.value = String(timeoutMs ?? 0); });

    const panels = {
      general: [
        account,
        el('div', { class: 'hint' }, 'Changes sync automatically to your own Google Drive.'),
        el('h3', {}, 'Appearance'),
        item('Theme', '“Auto” follows the DevTools theme.', themes),
      ],
      requests: [
        el('h3', {}, 'Sending'),
        item('Timeout', 'Cancel a request that takes longer.', timeout, 'label'),
      ],
      data: [
        el('h3', {}, 'Backup'),
        item('Export everything', 'Collections, environments and flows in one file. It includes secret values, not flow screenshots.', button('Export…', onExport)),
        item('Import', 'cURL, Postman or a Fetchwing backup.', button('Import…', onImport)),
        el('h3', {}, 'Danger zone'),
        item('Clear data on this device', 'Signs you out. Your Drive file is kept.', button('Clear…', onClear, 'btn danger')),
      ],
      keys: [
        el('h3', {}, 'Keyboard shortcuts'),
        [['Search requests', 'K'], ['Send request / run flow', 'Enter'], ['Find in response', 'F'], ['Zoom flow canvas to 100%', '0']]
          .map(([label, key]) => item(label, null, el('kbd', {}, `${mod} ${key}`))),
      ],
      about: [
        el('h3', {}, `Fetchwing v${manifest.version}`),
        el('div', { class: 'hint' }, 'API client and mock server for DevTools.'),
        item('Privacy policy', null, el('a', { href: new URL('privacy.html', manifest.homepage_url).href, target: '_blank', rel: 'noreferrer' }, 'Open')),
      ],
    };

    const body = el('div', { class: 'set-body' });
    const nav = el('nav', { 'aria-label': 'Settings sections' });
    const show = id => {
      body.replaceChildren(...panels[id].flat());
      for (const tab of nav.querySelectorAll('button')) tab.setAttribute('aria-current', String(tab.dataset.tab === id));
    };
    nav.append(
      ...TABS.map(([id, label]) => el('button', { type: 'button', dataset: { tab: id }, onclick: () => show(id) }, label)),
      el('span', { class: 'ver' }, `Fetchwing v${manifest.version}`));

    box.append(
      el('div', { class: 'set-head' }, el('h2', {}, 'Settings'),
        el('button', { type: 'button', class: 'ibtn', 'aria-label': 'Close', onclick: close }, icon('x'))),
      nav, body,
    );
    drawSync();
    drawTheme();
    show('general');
  }, { className: 'dialog settings-dialog', onClosed: () => { drawSync = null; } });
}
