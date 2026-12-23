// Page bar for a desktop (screen, window or tab) recording, run in the page the user is looking at and
// in the Recordings page. It follows the state the background keeps (desktopState) and shows each stage:
// choosing, countdown, recording with Stop, saving, then a card to view the result. Top frame only.
(() => {
  if (window !== window.top) return;
  if (window.__fetchwingDeskBar) { window.dispatchEvent(new Event('fw-desk-start')); return; }
  window.__fetchwingDeskBar = true;

  const COUNTDOWN_MS = 3000; // as in src/lib/countdown.js
  let host = null, root = null, poll = 0, dismissed = null, savedShown = null;
  let veil = null, veilRaf = 0, veilKey = null; // the big countdown in the middle of the screen
  const send = message => {
    try { return chrome.runtime.sendMessage(message); } catch { return Promise.reject(); /* extension reloaded */ }
  };
  const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

  const STYLE = `<style>
    * { box-sizing: border-box; }
    .bar { display: flex; align-items: center; gap: 10px; min-height: 52px; padding: 0 18px 0 9px; border-radius: 12px; background: #111827; color: #f9fafb;
      box-shadow: 0 8px 28px rgba(0, 0, 0, .4); font: 600 14px system-ui, -apple-system, "Segoe UI", sans-serif; white-space: nowrap; }
    .lead { width: 16px; height: 16px; border-radius: 50%; flex-shrink: 0; }
    .spin { border: 2px solid rgba(255,255,255,.25); border-top-color: #fff; animation: spin .8s linear infinite; }
    .amber { background: #fbbf24; } .red { background: #ef4444; animation: pulse 1.4s ease-in-out infinite; } .err { background: #ef4444; }
    .time { font: 600 14px ui-monospace, monospace; font-variant-numeric: tabular-nums; }
    .msg { padding-right: 10px; }
    .ib { all: unset; box-sizing: border-box; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 8px; cursor: pointer; background: rgba(255,255,255,.1); }
    .ib:hover:not(:disabled) { background: rgba(255,255,255,.2); }
    .ib:disabled { cursor: default; opacity: .4; }
    .ib:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    .ib svg { width: 16px; height: 16px; fill: currentColor; }
    .ib.stop svg { fill: #ef4444; }
    .ib.mic { width: auto; min-width: 34px; padding: 0 8px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font: 600 13px system-ui, -apple-system, "Segoe UI", sans-serif; }
    .ib.mic:disabled { opacity: 1; }
    .bar.rec { gap: 8px; padding: 0 16px 0 8px; }
    .bar.rec .lead, .bar.rec .sep { display: none; }
    .bar.rec:not(.note) .msg { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); } /* still read out */
    .bar.rec.note .msg { white-space: normal; max-width: 280px; font-size: 13px; }
    .bar.rec .ib:not(.mic) { width: 38px; }
    .bar.rec .ib { height: 38px; background: transparent; }
    .bar.rec .ib:hover:not(:disabled) { background: rgba(255,255,255,.12); }
    .bar.rec .ib svg { width: 20px; height: 20px; }
    .bar.rec .ib.stop svg { fill: #f0546e; }
    .bar.rec .time { min-width: 48px; font-size: 15px; }
    .bar.rec.paused .time { color: #fbbf24; }
    .sep { width: 1px; height: 22px; background: rgba(255,255,255,.18); }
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
    @keyframes spin { to { transform: rotate(360deg); } } @keyframes pulse { 50% { opacity: .35; } }
    @media (prefers-reduced-motion: reduce) { .spin, .red { animation: none; } }
  </style>`;

  const hide = () => { host?.remove(); host = root = bars = null; clearCount(); clearFx(); };

  // Cursor highlight: Chrome draws the real cursor into the video, so a yellow ring that follows it (and ripples on a click)
  // is drawn on the page itself and ends up in the recording. Only while recording, and not on a paused recording.
  let fx = null; // { host, ring, off() }
  function clearFx() { fx?.off(); fx?.host.remove(); fx = null; }
  function showFx() {
    if (fx?.host.isConnected) return;
    clearFx();
    const h = document.createElement('div');
    h.className = 'rr-block'; // the page recording keeps only an empty box for it
    h.style.cssText = 'all: initial; position: fixed; left: 0; top: 0; width: 0; height: 0; z-index: 2147483646; pointer-events: none;';
    const r = h.attachShadow({ mode: 'closed' });
    r.innerHTML = `<style>
      .ring { position: fixed; left: 0; top: 0; width: 32px; height: 32px; box-sizing: border-box; border-radius: 50%; border: 2px solid #f5b800; background: rgba(255, 214, 10, .35); box-shadow: 0 0 0 3px rgba(255, 214, 10, .3), 0 0 8px rgba(0, 0, 0, .25); opacity: 0; will-change: transform; }
      .pop { position: fixed; width: 32px; height: 32px; margin: -16px 0 0 -16px; box-sizing: border-box; border-radius: 50%; border: 2px solid #f5b800; background: rgba(255, 214, 10, .6); animation: pop .5s ease-out forwards; }
      @keyframes pop { to { transform: scale(2.2); opacity: 0; } }
    </style><div class="ring"></div>`;
    const ring = r.querySelector('.ring');
    let x = 0, y = 0, target = null, raf = 0;
    // The pointer's hotspot is not where its picture is centred: where the ring goes depends on the cursor shown.
    // Offsets are px from the hotspot to the middle of the cursor's picture.
    const CENTER = { text: [0, 0], hand: [3, 8], arrow: [5, 8] };
    const overText = () => {
      const range = document.caretRangeFromPoint?.(x, y);
      const node = range?.startContainer;
      if (node?.nodeType !== Node.TEXT_NODE) return false;
      const box = document.createRange();
      box.selectNodeContents(node);
      return [...box.getClientRects()].some(q => x >= q.left && x <= q.right && y >= q.top && y <= q.bottom);
    };
    const kind = () => {
      const el = target instanceof Element ? target : null;
      const cur = el ? getComputedStyle(el).cursor : 'auto';
      if (cur === 'text' || cur === 'vertical-text') return 'text';
      if (/pointer|grab/.test(cur)) return 'hand';
      if (cur !== 'auto') return 'arrow';
      return el?.closest('input:not([type=button],[type=checkbox],[type=radio],[type=submit],[type=range],[type=color]), textarea, [contenteditable]:not([contenteditable=false])') || overText() ? 'text' : 'arrow';
    };
    const place = () => {
      raf = 0;
      const [dx, dy] = CENTER[kind()];
      ring.style.transform = `translate(${x + dx - 16}px, ${y + dy - 16}px)`;
      ring.style.opacity = '1';
    };
    // The page hears nothing while the pointer is outside it (the browser's toolbar, another window) or inside a frame,
    // so the ring would stay behind where the pointer last was: hide it until the pointer is back on the page.
    const leave = () => { cancelAnimationFrame(raf); raf = 0; ring.style.opacity = '0'; };
    const move = e => {
      if (e.target instanceof HTMLIFrameElement || e.target instanceof HTMLFrameElement) return leave();
      x = e.clientX; y = e.clientY; target = e.target;
      if (!raf) raf = requestAnimationFrame(place);
    };
    const out = e => { if (!e.relatedTarget) leave(); };
    const down = e => {
      move(e);
      const [dx, dy] = CENTER[kind()];
      const pop = document.createElement('div');
      pop.className = 'pop';
      pop.style.left = `${e.clientX + dx}px`;
      pop.style.top = `${e.clientY + dy}px`;
      r.append(pop);
      setTimeout(() => pop.remove(), 600);
    };
    addEventListener('mousemove', move, true);
    addEventListener('mousedown', down, true);
    addEventListener('mouseout', out, true);
    addEventListener('blur', leave);
    document.documentElement.append(h);
    fx = { host: h, off: () => { removeEventListener('mousemove', move, true); removeEventListener('mousedown', down, true); removeEventListener('mouseout', out, true); removeEventListener('blur', leave); cancelAnimationFrame(raf); } };
  }

  // The countdown: a big number in the middle of the page, ring emptying over the three seconds.
  function clearCount() {
    cancelAnimationFrame(veilRaf);
    veil?.remove();
    if (veilKey) removeEventListener('keydown', veilKey, true);
    veil = veilKey = null;
  }
  function showCount(at) {
    if (veil?.isConnected) return;
    veil = document.createElement('div');
    veil.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647;';
    const r = veil.attachShadow({ mode: 'closed' });
    r.innerHTML = `<style>
      .veil { position: fixed; inset: 0; display: grid; place-items: center; background: rgba(15, 23, 42, .6); color: #fff; font: 500 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
      .ring { position: relative; width: 132px; height: 132px; display: grid; place-items: center; border-radius: 50%; background: #0f172a; box-shadow: 0 10px 36px rgba(0,0,0,.45); }
      .ring svg { position: absolute; inset: 0; transform: rotate(-90deg); }
      .num { font: 700 58px/1 system-ui, sans-serif; font-variant-numeric: tabular-nums; }
      .hint { position: absolute; top: calc(100% + 16px); left: 50%; transform: translateX(-50%); white-space: nowrap; color: #e2e8f0; font-size: 13px; }
    </style>
    <div class="veil"><div class="ring" role="status" aria-label="Recording starts soon">
      <svg viewBox="0 0 132 132" aria-hidden="true"><circle cx="66" cy="66" r="61" fill="none" stroke="#1e293b" stroke-width="6"/>
        <circle class="arc" cx="66" cy="66" r="61" fill="none" stroke="#14b8a6" stroke-width="6" stroke-linecap="round" stroke-dasharray="383" stroke-dashoffset="0"/></svg>
      <span class="num">3</span><span class="hint">Recording starts · Esc to cancel</span></div></div>`;
    const num = r.querySelector('.num'), arc = r.querySelector('.arc');
    const frame = () => {
      const left = Math.max(0, at + COUNTDOWN_MS - Date.now());
      num.textContent = String(Math.max(1, Math.ceil(left / 1000)));
      arc.style.strokeDashoffset = String(383 * (1 - left / COUNTDOWN_MS));
      veilRaf = requestAnimationFrame(frame);
    };
    frame();
    veilKey = e => { if (e.key === 'Escape' && e.isTrusted) { e.preventDefault(); e.stopPropagation(); send({ type: 'desktopStop' }).catch(() => {}); } };
    addEventListener('keydown', veilKey, true);
    document.documentElement.append(veil);
  }
  function mount() {
    if (host?.isConnected) return;
    hide();
    host = document.createElement('div');
    host.id = 'fw-desk-host';
    host.style.cssText = 'all: initial; position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 2147483647;';
    root = host.attachShadow({ mode: 'closed' });
    document.documentElement.append(host);
  }
  const ICON = { stop: '<svg viewBox="0 0 16 16"><rect x="3" y="3" width="10" height="10" rx="2"/></svg>', pause: '<svg viewBox="0 0 16 16"><rect x="3" y="2" width="3.5" height="12" rx="1"/><rect x="9.5" y="2" width="3.5" height="12" rx="1"/></svg>', mic: '<svg viewBox="0 0 16 16"><rect x="5.5" y="1" width="5" height="8.5" rx="2.5"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5V15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>', micOff: '<svg viewBox="0 0 16 16"><rect x="5.5" y="1" width="5" height="8.5" rx="2.5"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5V15M2 2l12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>', play: '<svg viewBox="0 0 16 16"><path d="M4 2.5v11l9-5.5z"/></svg>' };
  let bars = null; // the bar's parts, once built; the same elements are reused so the timer never steals focus
  function buildBar() {
    root.innerHTML = `${STYLE}<div class="bar" role="region" aria-label="Desktop recording">
      <button type="button" class="ib stop" aria-label="Stop recording" title="Stop and save">${ICON.stop}</button>
      <button type="button" class="ib pause" aria-label="Pause recording" title="Pause">${ICON.pause}</button>
      <button type="button" class="ib mic" aria-label="Microphone"></button>
      <span class="sep" aria-hidden="true"></span>
      <span class="lead" aria-hidden="true"></span><span class="time" hidden></span><span class="msg" role="status"></span></div>`;
    bars = { stop: root.querySelector('.stop'), pause: root.querySelector('.pause'), mic: root.querySelector('.mic'), lead: root.querySelector('.lead'), time: root.querySelector('.time'), msg: root.querySelector('.msg') };
    bars.stop.addEventListener('click', e => { if (e.isTrusted) { bars.stop.disabled = bars.pause.disabled = bars.mic.disabled = true; send({ type: 'desktopStop' }).catch(() => {}); } });
    bars.pause.addEventListener('click', e => { if (e.isTrusted) send({ type: 'desktopPause', paused: bars.pause.dataset.paused !== 'true' }).catch(() => {}); });
    bars.mic.addEventListener('click', e => { if (e.isTrusted) send({ type: 'desktopMic', on: bars.mic.dataset.on !== 'true' }).catch(() => {}); });
  }
  // On or off is always in sight, also while choosing what to share.
  function paintMic(on, live) {
    bars.mic.style.display = on === undefined ? 'none' : '';
    bars.mic.disabled = !live;
    if (bars.mic.dataset.on === String(on)) return;
    bars.mic.dataset.on = String(on);
    bars.mic.setAttribute('aria-pressed', String(Boolean(on)));
    bars.mic.title = on ? 'Microphone is on. Click to turn it off' : 'Microphone is off. Click to turn it on';
    bars.mic.innerHTML = on ? ICON.mic : `${ICON.micOff}<span>Mic off</span>`;
  }
  // stage look: lead = spinner/amber/red dot; recording = the two buttons work
  function paintBar({ lead, text, time, live, paused = false, mic, note = '' }) {
    if (!bars || !root.querySelector('.bar')) buildBar();
    const barEl = root.querySelector('.bar');
    barEl.classList.toggle('rec', Boolean(live)); // while recording: just Stop, Pause and the clock
    barEl.classList.toggle('paused', paused);
    bars.lead.className = `lead ${lead}`;
    barEl.classList.toggle('note', Boolean(note));
    if (bars.msg.textContent !== (note || text)) bars.msg.textContent = note || text;
    paintMic(mic, live);
    bars.time.hidden = time == null;
    if (time != null) bars.time.textContent = time;
    bars.stop.disabled = !live;
    bars.pause.disabled = !live;
    bars.pause.dataset.paused = String(paused);
    const label = paused ? 'Resume recording' : 'Pause recording';
    if (bars.pause.getAttribute('aria-label') !== label) { bars.pause.innerHTML = paused ? ICON.play : ICON.pause; bars.pause.setAttribute('aria-label', label); bars.pause.title = paused ? 'Resume' : 'Pause'; }
  }

  function showSaved(st) {
    if (savedShown === st.id) return;
    savedShown = st.id;
    root.innerHTML = `${STYLE}<div class="card" role="dialog" aria-label="Recording saved">
      <div class="th"><img alt="" hidden><i hidden></i>
        <div class="top"><button type="button" class="del" aria-label="Delete recording" title="Delete"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button><button type="button" class="close" aria-label="Close" title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div></div>
      <div class="info"><div><b>Recording saved</b><span class="where"></span></div><button type="button" class="go">View</button></div></div>`;
    root.querySelector('.where').textContent = st.folder ? `In “${st.folder}”` : 'In All recordings';
    root.querySelector('.close').addEventListener('click', e => { if (e.isTrusted) { dismissed = st.id; hide(); send({ type: 'desktopDismiss', id: st.id }).catch(() => {}); } });
    root.querySelector('.go').addEventListener('click', e => { if (!e.isTrusted) return; dismissed = st.id; hide(); send({ type: 'openRecording', id: st.id }).catch(() => {}); });
    const del = root.querySelector('.del');
    del.addEventListener('click', e => {
      if (!e.isTrusted) return;
      del.disabled = true;
      send({ type: 'deleteRecording', id: st.id }).then(res => {
        if (!res?.ok) { del.disabled = false; del.title = 'Could not delete'; return; }
        dismissed = st.id;
        send({ type: 'desktopStop' }).catch(() => {}); // clears the saved state
        hide();
      }, () => { del.disabled = false; del.title = 'Could not delete'; });
    });
    root.querySelector('.go').focus();
    send({ type: 'recordingSummary', id: st.id }).then(info => {
      if (!info?.ok || !root) return;
      const img = root.querySelector('.th img'), len = root.querySelector('.th i');
      if (info.thumb) { img.src = info.thumb; img.hidden = false; }
      if (info.ms != null) { len.textContent = clock(info.ms); len.hidden = false; }
    }, () => {});
  }

  function render(st) {
    if (!st) { savedShown = null; return hide(); }
    if (st.stage === 'saved' && dismissed === st.id) return hide();
    mount();
    host.style.display = st.stage === 'ready' ? 'none' : '';
    if (st.stage !== 'ready') clearCount();
    if (st.stage === 'rec' && !st.paused) showFx(); else clearFx();
    if (st.stage === 'pick') paintBar({ lead: 'spin', text: 'Select a screen to share', mic: Boolean(st.mic) });
    else if (st.stage === 'ready') { host.style.display = 'none'; showCount(st.at); return; } // the number is big, in the middle, not in the bar
    else if (st.stage === 'rec') {
      const upTo = st.paused ? st.pausedAt : Date.now();
      paintBar({ lead: st.paused ? 'amber' : 'red', text: st.paused ? 'Paused' : 'Recording', time: clock(upTo - st.startedAt - (st.pausedMs || 0)), live: true, paused: Boolean(st.paused),
        mic: Boolean(st.mic), note: st.micNote && Date.now() - st.micNote.at < 6000 ? st.micNote.text : '' });
    } else if (st.stage === 'saving') paintBar({ lead: 'spin', text: 'Saving the recording…' });
    else if (st.stage === 'saved') showSaved(st);
    else if (st.stage === 'error') paintBar({ lead: 'err', text: st.message || 'Recording failed' });
  }

  function start() {
    clearInterval(poll);
    const once = () => send({ type: 'desktopState' }).then(reply => {
      render(reply?.state ?? null);
      if (!reply?.state) clearInterval(poll); // nothing recording: stop asking until told to start again
    }, () => { clearInterval(poll); hide(); });
    once();
    poll = setInterval(once, 500);
  }
  window.addEventListener('fw-desk-start', start);
  start();
})();
