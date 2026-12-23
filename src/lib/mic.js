// The microphone in Desktop recordings: off until the user turns it on, on the recording bar or in New
// recording; the choice is remembered (storage.local recMic). Chrome shows its question for no hidden page,
// so for the bar a small frame of ours on the user's page asks (src/grant/mic.html). The answer counts for Fetchwing, not for that site.

export const micState = async () => (await navigator.permissions.query({ name: 'microphone' })).state;

// On only while Chrome still allows it: "Allow this time" runs out.
export async function micOn() {
  const { recMic } = await chrome.storage.local.get('recMic');
  return Boolean(recMic) && (await micState()) === 'granted';
}

export const setMic = on => chrome.storage.local.set({ recMic: on });

// Why the microphone cannot be used, in words the user can act on.
export function micError({ name, message = '' } = {}) {
  if (name === 'NotFoundError') return 'No microphone was found. Connect one and try again.';
  if (name === 'NotReadableError') return 'The microphone could not be opened. Another app may be using it.';
  if (/system/i.test(message)) return 'Your computer does not let Chrome use the microphone. Allow Chrome in the system\'s microphone privacy settings.';
  if (/dismissed/i.test(message)) return 'The microphone stays off until you choose Allow in Chrome\'s question.';
  if (name === 'NotAllowedError') return 'The microphone is blocked for Fetchwing. Allow it in Chrome: Settings, Privacy and security, Site settings, Microphone.';
  return `The microphone is not available${message ? `: ${message}` : '.'}`;
}

// Shows Chrome's question when needed. '' when the microphone can be used, else what is wrong.
export async function askMic() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(t => t.stop());
    return '';
  } catch (err) { return micError(err); }
}

// Runs in the page: the frame is invisible while Chrome asks, then shows its one-line result and goes.
function micFrame(url, extensionId) {
  document.getElementById('fw-mic-frame')?.remove();
  const f = document.createElement('iframe');
  f.id = 'fw-mic-frame';
  f.className = 'rr-block';
  f.title = 'Fetchwing microphone';
  f.allow = `microphone chrome-extension://${extensionId}`; // the url is a one-time address that leads to this one
  f.style.cssText = 'all: initial; position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); width: min(440px, 92vw); height: 84px; border: 0; z-index: 2147483647; opacity: 0; pointer-events: none; color-scheme: normal;';
  addEventListener('message', function result(e) {
    if (e.source !== f.contentWindow || e.data !== 'fw-mic-result') return;
    removeEventListener('message', result);
    f.style.opacity = '1';
    setTimeout(() => f.remove(), 6000);
  });
  f.src = url;
  document.documentElement.append(f);
}

// Puts Chrome's question on a page. '' when it is there, else why not.
export async function askOnPage(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: micFrame, args: [chrome.runtime.getURL('src/grant/mic.html'), chrome.runtime.id] });
    return '';
  } catch { return 'Chrome cannot ask for the microphone on this page. Open a regular web page and try again.'; }
}
