// Floating recording bar (isolated world, top frame only). Loaded after mock-bridge.js in fw-rec:
// it shows once the bridge hears from the background that this tab is recording, and leaves when it ends.
// The host is blocked from rrweb (blockSelector in scripts/recorder-entry.js), so replays never show it.
(() => {
  if (window !== window.top || window.__fetchwingRecBar) return;
  window.__fetchwingRecBar = true;

  let host = null;
  let root = null;
  let timer = null;

  const send = message => {
    try { return chrome.runtime.sendMessage(message); } catch { return Promise.reject(); /* extension reloaded */ }
  };
  const hide = () => {
    clearInterval(timer);
    clearTimeout(timer);
    host?.remove();
    host = null;
  };

  // Replaces the bar with a card that says where the recording went and offers to open it.
  function showSaved(id) {
    clearInterval(timer);
    if (!host?.isConnected || !root) return hide();
    root.innerHTML = `<style>
      .card { width: 300px; padding: 8px; border-radius: 16px; background: #0f172a; color: #f8fafc; box-shadow: 0 10px 28px rgba(0, 0, 0, .4); font: 500 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
      .th { position: relative; aspect-ratio: 16 / 9; border-radius: 10px; overflow: hidden; background: linear-gradient(135deg, #3b82f6, #1e3a8a); }
      .th img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
      .th i { position: absolute; right: 6px; bottom: 6px; padding: 1px 6px; border-radius: 5px; background: rgba(0,0,0,.72); font: 11px ui-monospace, monospace; font-style: normal; }
      .top { position: absolute; top: 6px; right: 6px; display: flex; gap: 4px; }
      .top button { all: unset; cursor: pointer; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: rgba(15,23,42,.72); color: #fff; }
      .top button:hover { background: rgba(15,23,42,.92); } .top .del:hover { color: #fca5a5; }
      .top button:disabled { opacity: .5; cursor: default; }
      .top svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
      .info { display: flex; align-items: center; gap: 10px; padding: 10px 6px 4px; }
      .info > div { flex: 1; min-width: 0; }
      .card b { display: block; font-size: 14px; } .where { display: block; color: #94a3b8; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .go { all: unset; cursor: pointer; height: 34px; padding: 0 16px; box-sizing: border-box; display: inline-flex; align-items: center; border-radius: 999px; background: #14b8a6; color: #042f2e; font-weight: 700; }
      .card button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    </style>
    <div class="card" role="dialog" aria-label="Recording saved">
      <div class="th"><img alt="" hidden><i hidden></i>
        <div class="top"><button type="button" class="del" aria-label="Delete recording" title="Delete"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button><button type="button" class="close" aria-label="Close" title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div></div>
      <div class="info"><div><b>Recording saved</b><span class="where">In All recordings</span></div><button type="button" class="go">View</button></div></div>`;
    send({ type: 'recordingSummary', id }).then(info => {
      if (!info?.ok || !root) return;
      const img = root.querySelector('.th img'), len = root.querySelector('.th i');
      if (info.thumb) { img.src = info.thumb; img.hidden = false; }
      if (info.ms != null) { const t = Math.round(info.ms / 1000); len.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; len.hidden = false; }
    }, () => {});
    root.querySelector('.close').addEventListener('click', e => { if (e.isTrusted) hide(); });
    root.querySelector('.go').addEventListener('click', e => {
      if (!e.isTrusted) return;
      hide();
      send({ type: 'openRecording', id }).catch(() => {});
    });
    const del = root.querySelector('.del');
    del.addEventListener('click', e => {
      if (!e.isTrusted) return;
      del.disabled = true;
      send({ type: 'deleteRecording', id }).then(res => {
        if (res?.ok) return hide();
        del.disabled = false; del.title = 'Could not delete';
      }, () => { del.disabled = false; del.title = 'Could not delete'; });
    });
    root.querySelector('.go').focus();
    timer = setTimeout(hide, 30000);
  }

  function show(id, startedAt) {
    if (host?.isConnected) return;
    hide(); // a host left behind when documentElement was replaced
    host = document.createElement('div');
    host.id = 'fw-rec-host';
    host.style.cssText = 'all: initial; position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 2147483647;';
    root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      .bar { display: flex; align-items: center; gap: 10px; padding: 6px 6px 6px 14px; border-radius: 12px;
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
      <button type="button" aria-label="Stop recording">Stop</button>
    </div>`;
    const time = root.querySelector('.time');
    const stop = root.querySelector('button');
    stop.addEventListener('click', event => {
      if (!event.isTrusted) return; // page scripts can't press Stop
      stop.disabled = true;
      send({ type: 'stopRecording' }).then(reply => (reply?.ok ? showSaved(id) : (stop.disabled = false)), () => { stop.disabled = false; });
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
      send({ type: 'recordingState' }).then(state => { if (state?.session?.id === id) return; if (state?.ended?.id === id) showSaved(id); else hide(); }, hide);
    }, 1000);
  }

  // Only ever shows. The flags can be turned off from the page (a forged fetchwing-rec-stop makes the
  // bridge report off), so hiding is left to the background: the poll in show() and a confirmed Stop.
  function decide() {
    const id = window.__fetchwingRecordingId;
    if (window.__fetchwingRecordingOn !== true || !id) return;
    send({ type: 'recordingState' }).then(({ session } = {}) => {
      if (session?.id === id && !session.partOf) show(id, session.startedAt); // a desktop recording has its own bar
    }, () => {});
  }

  addEventListener('fetchwing-recording', decide);
  if (typeof window.__fetchwingRecordingOn === 'boolean') decide();
})();
