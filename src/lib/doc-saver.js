// Autosave for a recording's docs. Text stays here until it is stored, so a failed write loses nothing:
// the next edit or flush tries again, and `unsaved` gives it back when the recording is reopened.

// save(id, doc) -> Promise; onError(err) is told about each failed write.
export function createDocSaver({ save, onError, delay = 500 }) {
  const pending = new Map(); // recording id -> newest doc not yet stored
  let timer = null;
  async function flush() {
    clearTimeout(timer);
    await Promise.all([...pending].map(async ([id, doc]) => {
      try {
        await save(id, doc);
        if (pending.get(id) === doc) pending.delete(id); // else newer text came while this was written
      } catch (err) { onError(err); }
    }));
  }
  return {
    edit(id, doc) {
      pending.set(id, doc);
      clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
    flush,
    unsaved: id => pending.get(id),
    allUnsaved: () => [...pending],
  };
}
