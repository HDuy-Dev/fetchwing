// What the Compare view needs to know about a pasted text.

// null when blank; { value } for a JSON object or array; { error } otherwise.
export function parseSlot(text) {
  if (!text.trim()) return null;
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== 'object') return { error: 'needs a JSON object or array.' };
    return { value };
  } catch (e) {
    return { error: e.message };
  }
}

export function sizeLabel(text) {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
