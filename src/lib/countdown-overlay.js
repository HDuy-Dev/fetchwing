// "Get ready" countdown shown on the page before a tab recording starts. The popup closes as soon
// as the page takes focus, so the injected function itself asks the background to start.

// Injected with chrome.scripting.executeScript (isolated world). It is serialized, so it must not
// use anything from this module. Same 3-2-1 rule as countdownState (src/lib/countdown.js).
export function showCountdown(tabId, url, seconds = 3) {
  if (window.__fetchwingCountdown) return;
  const host = document.createElement('div');
  host.id = 'fw-countdown-host';
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    .veil { position: fixed; inset: 0; display: grid; place-items: center; background: rgba(15, 23, 42, .55);
      font: 600 16px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: #fff; }
    .card { display: grid; justify-items: center; gap: 6px; padding: 28px 44px; border-radius: 20px;
      background: rgba(15, 23, 42, .92); box-shadow: 0 20px 50px rgba(0, 0, 0, .35); }
    .num { font-size: 72px; line-height: 1; font-variant-numeric: tabular-nums; }
    .hint { font-weight: 400; font-size: 13px; color: #cbd5e1; }
  </style>
  <div class="veil"><div class="card" role="dialog" aria-label="Recording starts soon">
    <div>Get ready</div><div class="num" aria-live="polite"></div>
    <div class="hint">Press Esc to cancel</div>
  </div></div>`;
  const num = root.querySelector('.num');
  let left = seconds;
  let timer = null;
  const end = () => {
    clearTimeout(timer);
    removeEventListener('keydown', onKey, true);
    host.remove();
    window.__fetchwingCountdown = null;
  };
  function onKey(event) {
    if (!event.isTrusted || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    end();
  }
  const tick = () => {
    if (left === 0) {
      end();
      try { chrome.runtime.sendMessage({ type: 'startRecording', tabId, url })?.catch(() => {}); } catch { /* extension reloaded */ }
      return;
    }
    num.textContent = String(left--);
    timer = setTimeout(tick, 1000);
  };
  window.__fetchwingCountdown = { cancel: end }; // lets the popup's Stop cancel it
  addEventListener('keydown', onKey, true);
  document.documentElement.append(host);
  tick();
}

export const injectCountdown = (tabId, url) =>
  chrome.scripting.executeScript({ target: { tabId }, func: showCountdown, args: [tabId, url] });

export const cancelCountdown = tabId =>
  chrome.scripting.executeScript({ target: { tabId }, func: () => { window.__fetchwingCountdown?.cancel(); } });
