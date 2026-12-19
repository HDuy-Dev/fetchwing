// Pure model for the Recordings library: folders, search and origin thumbnails.
export const UNSORTED = '\u0000unsorted';

export const folderKey = (name) => String(name).trim().toLowerCase();

export function cleanFolderName(name, existing) {
  const clean = String(name).trim().replace(/\s+/g, ' ');
  if (!clean) return { ok: false, error: 'empty' };
  if (existing.some((f) => folderKey(f) === folderKey(clean))) return { ok: false, error: 'exists' };
  return { ok: true, name: clean };
}

export function folderList(stored, metas) {
  const seen = new Set();
  const out = [];
  for (const f of [...stored, ...metas.map((m) => m.folder)]) {
    if (!f || seen.has(folderKey(f))) continue;
    seen.add(folderKey(f));
    out.push(f);
  }
  return out;
}

export function folderCounts(metas, folders) {
  const byFolder = Object.fromEntries(folders.map((f) => [f, 0]));
  let unsorted = 0;
  for (const m of metas) {
    const f = m.folder && folders.find((x) => folderKey(x) === folderKey(m.folder));
    if (f) byFolder[f]++;
    else unsorted++;
  }
  return { all: metas.length, unsorted, byFolder };
}

export function filterRecordings(metas, { folder = null, query = '' } = {}) {
  const q = query.trim().toLowerCase();
  if (q) return metas.filter((m) => [m.name, m.origin, m.folder].some((v) => String(v ?? '').toLowerCase().includes(q)));
  if (folder === UNSORTED) return metas.filter((m) => !m.folder);
  if (folder) return metas.filter((m) => m.folder && folderKey(m.folder) === folderKey(folder));
  return metas;
}

export function thumbStyle(origin) {
  let host;
  try { host = new URL(origin).host.replace(/^www\./, ''); } catch { return { hue: 0, initial: '?' }; }
  let h = 0;
  for (const c of host) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return { hue: h % 360, initial: (host[0] || '?').toUpperCase() };
}

// The recording to show after deletedId goes: the next in list order, else the previous, else null.
export function nextAfterDelete(metas, deletedId) {
  const i = metas.findIndex((m) => m.id === deletedId);
  if (i < 0) return null;
  return (metas[i + 1] ?? metas[i - 1])?.id ?? null;
}

// Card date: "Just now", "5m ago", "3h ago", "Yesterday", "4 days ago", then "6 Dec" (with the year when not this year).
export function relativeDate(ts, now = Date.now()) {
  const min = Math.floor((now - ts) / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min}m ago`;
  const day = (t) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000; };
  const days = day(now) - day(ts);
  if (days < 1) return `${Math.floor(min / 60)}h ago`;
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return `${d.getDate()} ${d.toLocaleString('en', { month: 'short' })}${sameYear ? '' : ` ${d.getFullYear()}`}`;
}

// Desktop recordings are stored as kind 'video'; older ones have no kind and are tab recordings.
export const sourceLabel = (meta) => (meta?.kind === 'video' ? 'Desktop' : 'Tab');
