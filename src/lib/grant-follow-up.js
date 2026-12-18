// What the grant window finishes once access is given. The popup that opened it
// has usually closed by then, so the window does the rest itself.

const UNREACHABLE = 'Could not reach Fetchwing.';

// record: { tabId, url } starts a recording after the grant; addOrigin adds the site to the running one.
export function grantPath(origin, mockId, { record, addOrigin } = {}) {
  const params = new URLSearchParams({ origin });
  if (record) { params.set('rec', 'start'); params.set('tab', String(record.tabId)); params.set('url', record.url); }
  else if (addOrigin) params.set('rec', 'origin');
  else params.set('site', '1');
  if (mockId) params.set('mock', mockId);
  return `src/grant/grant.html?${params}`;
}

// Returns an error message, or null.
export async function completeGrant({ send, origin, mockId, rec, tabId, url }) {
  const steps = rec === 'start' ? [{ type: 'startRecording', tabId, url }]
    : rec === 'origin' ? [{ type: 'recAddOrigin', origin }]
    : [{ type: 'addMockSite', origin }];
  if (mockId) steps.push({ type: 'mutate', mutation: { type: 'setMockEnabled', id: mockId, enabled: true } });
  for (const step of steps) {
    const res = await send(step).catch(() => undefined);
    if (!res?.ok) return res?.error ?? UNREACHABLE;
  }
  return null;
}
