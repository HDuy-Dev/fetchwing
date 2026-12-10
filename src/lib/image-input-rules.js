// Which pasted or dropped files become images on a flow canvas. Pure helpers only.

import { IMAGE_MAX_BYTES } from './flow-image.js';

const isImage = f => typeof f?.type === 'string' && f.type.startsWith('image/');

// A paste belongs to the canvas only when nothing is being typed in and it carries an image.
export function isCanvasPaste({ editingNote, targetEditable, files }) {
  return !editingNote && !targetEditable && (files ?? []).some(isImage);
}

// Images to add, and the rest by name.
export function partitionFiles(files) {
  const images = [], rejected = [];
  for (const f of files ?? []) {
    if (isImage(f)) images.push(f);
    else rejected.push({ name: f?.name || 'Untitled', reason: 'type' });
  }
  return { images, rejected };
}

export const tooBig = bytes => bytes > IMAGE_MAX_BYTES;

const WHY = { type: 'not an image', size: 'over 2 MB after compressing' };

// The toast text for files that weren't added: a title line, then one line per file.
export function rejectMessage(rejected) {
  if (!rejected?.length) return '';
  const n = rejected.length;
  return [`Couldn't add ${n} file${n === 1 ? '' : 's'}`, ...rejected.map(r => `${r.name} — ${WHY[r.reason] ?? WHY.type}`)].join('\n');
}
