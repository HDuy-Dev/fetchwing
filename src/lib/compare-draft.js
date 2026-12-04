// The compare draft: the two pasted texts and the ignored key names, kept in local
// storage only. It never touches the synced workspace, and each slot has its own key
// so one window writing A never carries a stale copy of B.

export const DRAFT_KEYS = ['compareA', 'compareB', 'compareIgnore'];

const SLOT_KEY = { A: 'compareA', B: 'compareB' };

export async function loadDraft(storage) {
  const got = await storage.get(DRAFT_KEYS);
  return {
    a: got.compareA ?? '',
    b: got.compareB ?? '',
    ignore: got.compareIgnore ?? [],
  };
}

export function setSlot(storage, slot, text) {
  return storage.set({ [SLOT_KEY[slot]]: text });
}

export function setBoth(storage, { a, b }) {
  return storage.set({ compareA: a, compareB: b });
}

export function setIgnore(storage, keys) {
  return storage.set({ compareIgnore: keys });
}

// Picks our keys out of a storage.onChanged `changes` object; a removed key reads as empty.
export function draftChange(changes) {
  const out = {};
  if (changes.compareA) out.a = changes.compareA.newValue ?? '';
  if (changes.compareB) out.b = changes.compareB.newValue ?? '';
  if (changes.compareIgnore) out.ignore = changes.compareIgnore.newValue ?? [];
  return Object.keys(out).length ? out : null;
}
