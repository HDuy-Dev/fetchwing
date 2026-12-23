// The Docs tab of the viewer: rich text about the open recording, kept in its meta as `docs`.
import { createRichText, hasText } from '../panel/rich-text.js';
import { createDocSaver } from '../lib/doc-saver.js';
import { toast } from '../panel/ui.js';

const LEFT = 'fw.rec.docs'; // [[id, doc]] not yet stored when the page went away

// onText(has) says whether the open recording has any docs text.
export function createDocsTab({ store, readOnly, onText }) {
  const pane = document.getElementById('docsPane');
  const saver = createDocSaver({
    save: (id, docs) => store.finish(id, { docs }),
    onError: err => toast(`Docs not saved: ${err?.message || err}`, 4000),
  });
  let editor = null;

  // Leaving the text (another tab, another app) saves at once; so does leaving the page.
  pane.addEventListener('focusout', saver.flush);
  // IndexedDB may not finish a write once the page is going, so what is unsaved also goes to localStorage,
  // which is written at once, and the next viewer stores it.
  addEventListener('pagehide', () => {
    const left = saver.allUnsaved();
    saver.flush();
    try { if (left.length) localStorage.setItem(LEFT, JSON.stringify(left)); } catch { /* storage full or off: the write above may still land */ }
  });
  if (!readOnly) {
    try {
      for (const [id, doc] of JSON.parse(localStorage.getItem(LEFT)) ?? []) saver.edit(id, doc);
      saver.flush().then(() => { if (!saver.allUnsaved().length) localStorage.removeItem(LEFT); });
    } catch { /* unreadable: nothing to bring back */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) saver.flush(); });

  function close() {
    saver.flush();
    editor?.destroy();
    editor = null;
    pane.textContent = '';
  }

  return {
    open(meta) {
      close();
      const doc = saver.unsaved(meta.id) ?? meta.docs;
      editor = createRichText({
        doc,
        readOnly,
        label: 'Recording docs',
        placeholder: 'Write about this recording: what happens, what you expected…',
        onChange: next => { saver.edit(meta.id, next); onText(hasText(next)); },
      });
      pane.append(editor.dom);
      onText(hasText(doc));
    },
    close,
    flush: saver.flush,
  };
}
