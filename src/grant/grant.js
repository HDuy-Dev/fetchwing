import { resolveMode } from '../lib/theme.js';
// Same theme as the panel (shared extension origin), else dark.
let mode = null;
try { mode = JSON.parse(localStorage.getItem('fw.mode')); } catch {}
document.documentElement.dataset.mode = resolveMode(mode);

import { completeGrant } from '../lib/grant-follow-up.js';

const params = new URLSearchParams(location.search);
// One origin from the popup and the request editor, several from a flow's Run.
const origins = params.getAll('origin').filter(Boolean);
const origin = origins[0] || '';
// Set when the toolbar popup opened this window: finish its job here.
const forSite = params.get('site') === '1';
const rec = params.get('rec');
if (rec) document.getElementById('intro').textContent = 'Allow access to record this site. The page reloads, then everything you do is recorded.';
document.getElementById('origin').textContent = origins.join(', ');
document.getElementById('allow').addEventListener('click', async () => {
  const granted = await chrome.permissions.request({ origins: origins.map(o => `${o}/*`) });
  const result = document.getElementById('result');
  if (!granted) {
    result.textContent = 'Access was not granted.';
    return;
  }
  if (forSite || rec) {
    const error = await completeGrant({ send: msg => chrome.runtime.sendMessage(msg), origin, mockId: params.get('mock'), rec, tabId: Number(params.get('tab')), url: params.get('url') });
    if (error) {
      result.textContent = error;
      return;
    }
    result.textContent = rec ? 'Done.' : 'Done. Mocks now run on this site.';
  } else {
    result.textContent = 'Access granted. You can close this window and try again in Fetchwing.';
  }
  setTimeout(() => window.close(), 1200);
});
