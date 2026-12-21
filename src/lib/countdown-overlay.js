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
    .veil { position: fixed; inset: 0; display: grid; place-items: center; background: rgba(15, 23, 42, .6);
      font: 500 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: #fff; }
    .ring { position: relative; width: 112px; height: 112px; display: grid; place-items: center; border-radius: 50%;
      background: rgba(15, 23, 42, .92); box-shadow: 0 16px 40px rgba(0, 0, 0, .35); }
    svg { position: absolute; inset: 0; transform: rotate(-90deg); }
    .arc { transition: stroke-dashoffset 1s linear; }
    .num { font: 700 46px/1 system-ui, sans-serif; font-variant-numeric: tabular-nums; }
    .hint { position: absolute; top: calc(100% + 14px); left: 50%; transform: translateX(-50%); white-space: nowrap; color: #e2e8f0; font-size: 12px; }
    @media (prefers-reduced-motion: reduce) { .arc { transition: none; } }
  </style>
  <div class="veil"><div class="ring" role="dialog" aria-label="Recording starts soon">
    <svg viewBox="0 0 112 112" aria-hidden="true"><circle cx="56" cy="56" r="52" fill="none" stroke="#1e293b" stroke-width="5"/>
      <circle class="arc" cx="56" cy="56" r="52" fill="none" stroke="#14b8a6" stroke-width="5" stroke-linecap="round" stroke-dasharray="327" stroke-dashoffset="0"/></svg>
    <div class="num" aria-live="polite"></div>
    <div class="hint">Get ready · Esc to cancel</div>
  </div></div>`;
  const arc = root.querySelector('.arc');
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
    num.textContent = String(left);
    const offset = String(327 * (seconds - left + 1) / seconds); // the ring empties over each second
    requestAnimationFrame(() => { arc.style.strokeDashoffset = offset; }); // after the first paint, so it animates
    left--;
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
