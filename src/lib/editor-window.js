// The editor tab: the DevTools panel page opened on its own in a browser tab.

const PAGE = 'src/panel/panel.html';

export function editorUrl(requestId, tabId, { flowId, section } = {}) {
  const params = new URLSearchParams({ window: '1' });
  if (requestId) params.set('request', requestId);
  if (flowId) params.set('flow', flowId);
  if (section) params.set('section', section);
  if (tabId) params.set('tabId', String(tabId));
  return `${PAGE}?${params}`;
}

export function editorParams(search) {
  const params = new URLSearchParams(search);
  return {
    isEditor: params.get('window') === '1',
    requestId: params.get('request'),
    flowId: params.get('flow'),
    section: params.get('section'),
    tabId: Number(params.get('tabId')) || null,
  };
}

const isEditorPage = (url, pageUrl) => {
  const [path, search = ''] = String(url).split('?');
  return path === pageUrl && editorParams(search).isEditor;
};

// Outside DevTools the web tab's address is readable only while Chrome lets us, so
// the site step can be skipped; say so rather than leave a mock quietly not running.
export function unknownSiteNotice({ isEditorWindow, origin }) {
  if (!isEditorWindow || /^https?:\/\//.test(origin ?? '')) return null;
  return 'Mock is on, but this window can’t tell which site you’re on. If it doesn’t run there, open the Fetchwing popup on that site and press “Enable here”.';
}

// Shows the request, flow or section in the editor tab, opening one only if there is none.
export async function openEditorTab(chrome, { requestId, flowId, tabId, section }) {
  const pageUrl = chrome.runtime.getURL(PAGE);
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const open = contexts.find(c => isEditorPage(c.documentUrl, pageUrl));
  if (open) {
    try {
      // Written first: activating the tab may close the popup. `at` makes a repeat count as a change.
      await chrome.storage.session.set({ reveal: { requestId, flowId: flowId ?? null, section: section ?? null, tabId: tabId ?? null, at: Date.now() } });
      await chrome.tabs.update(open.tabId, { active: true });
      await chrome.windows.update(open.windowId, { focused: true });
      return;
    } catch {
      // The tab closed in the meantime; open a fresh one.
    }
  }
  await chrome.tabs.create({ url: chrome.runtime.getURL(editorUrl(requestId, tabId, { flowId, section })) });
}
