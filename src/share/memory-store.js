// Stands in for src/lib/recording-store.js inside the standalone player (scripts/build-shared-player.mjs
// swaps it in): the one shared recording and the page recording linked to it, read from the page itself.
// Read-only: the viewer's rename, move and delete never run here, because the library is hidden.

const READ_ONLY = 'This copy of the recording is read-only';

// data = { recordings: [{ meta, chunks }] }, plus the decoded video for the recording that has one.
export function openRecordingStore(data = globalThis.__fwShared) {
  const all = data?.recordings ?? [];
  const find = id => all.find(r => r.meta.id === id) ?? null;
  const refuse = async () => { throw new Error(READ_ONLY); };
  return {
    create: refuse, append: refuse, finish: refuse, remove: refuse, clear: refuse,
    meta: async id => find(id)?.meta ?? null,
    // Same filter as the real store: the page recording linked to a video is not listed.
    list: async () => all.map(r => r.meta).filter(m => !m.partOf).sort((a, b) => b.startedAt - a.startedAt),
    load: async id => find(id) ?? null,
  };
}

export const saveRecording = async () => { throw new Error(READ_ONLY); };
