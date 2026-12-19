// Recording folder names kept in a storage area (chrome.storage.local, injected).
import { cleanFolderName, folderList } from './library.js';

const KEY = 'recFolders';

export function createFolderStore(area) {
  const list = async () => (await area.get(KEY))[KEY] ?? [];
  return {
    list,
    async add(name, metas) {
      const stored = await list();
      const res = cleanFolderName(name, folderList(stored, metas));
      if (res.ok) await area.set({ [KEY]: [...stored, res.name] });
      return res;
    },
  };
}
