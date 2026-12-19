// Floating recording bar (isolated world, top frame only). Loaded after mock-bridge.js in fw-rec:
// it shows once the bridge hears from the background that this tab is recording, and leaves when it ends.
// The host is blocked from rrweb (blockSelector in scripts/recorder-entry.js), so replays never show it.
(() => {
  if (window !== window.top || window.__fetchwingRecBar) return;
  window.__fetchwingRecBar = true;

  let host = null;
  let timer = null;

  const send = message => {
    try { return chrome.runtime.sendMessage(message); } catch { return Promise.reject(); /* extension reloaded */ }
  };
  const hide = () => {
    clearInterval(timer);
    host?.remove();
    host = null;
  };

  function show(id, startedAt) {
    if (host?.isConnected) return;
    hide(); // a host left behind when documentElement was replaced
    host = document.createElement('div');
    host.id = 'fw-rec-host';
    host.style.cssText = 'all: initial; position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 2147483647;';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      .bar { display: flex; align-items: center; gap: 10px; padding: 6px 6px 6px 14px; border-radius: 999px;
        background: #0f172a; color: #f8fafc; box-shadow: 0 8px 24px rgba(0, 0, 0, .3);
        font: 500 13px/1 system-ui, -apple-system, "Segoe UI", sans-serif; }
      .dot { width: 10px; height: 10px; border-radius: 50%; background: #ef4444; animation: pulse 1.4s ease-in-out infinite; }
      @keyframes pulse { 50% { opacity: .35; } }
      @media (prefers-reduced-motion: reduce) { .dot { animation: none; } }
      .time { font-variant-numeric: tabular-nums; min-width: 38px; }
      .status { color: #cbd5e1; }
      button { all: unset; cursor: pointer; padding: 8px 14px; border-radius: 999px; background: #ef4444; color: #fff; font-weight: 600; }
      button:hover { background: #dc2626; }
      button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    </style>
    <div class="bar" role="toolbar" aria-label="Fetchwing recording">
      <span class="dot" aria-hidden="true"></span>
      <span class="time" role="timer" aria-label="Recording time">0:00</span>
      <span class="status">Recording</span>
      <button type="button" aria-label="Stop recording">Stop</button>
    </div>`;
    const time = root.querySelector('.time');
    const stop = root.querySelector('button');
    stop.addEventListener('click', event => {
      if (!event.isTrusted) return; // page scripts can't press Stop
      stop.disabled = true;
      send({ type: 'stopRecording' }).then(reply => (reply?.ok ? hide() : (stop.disabled = false)), () => { stop.disabled = false; });
    });
    const paint = () => {
      const s = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
      time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    paint();
    document.documentElement.append(host);
    // The background may end it from elsewhere (popup Stop, size cap, another recording).
    timer = setInterval(() => {
      paint();
      send({ type: 'recordingState' }).then(state => { if (state?.session?.id !== id) hide(); }, hide);
    }, 1000);
  }

  // Only ever shows. The flags can be turned off from the page (a forged fetchwing-rec-stop makes the
  // bridge report off), so hiding is left to the background: the poll in show() and a confirmed Stop.
  function decide() {
    const id = window.__fetchwingRecordingId;
    if (window.__fetchwingRecordingOn !== true || !id) return;
    send({ type: 'recordingState' }).then(({ session } = {}) => {
      if (session?.id === id) show(id, session.startedAt);
    }, () => {});
  }

  addEventListener('fetchwing-recording', decide);
  if (typeof window.__fetchwingRecordingOn === 'boolean') decide();
})();
