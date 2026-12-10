// Turns a pasted, dropped or picked picture into what the image store keeps. Browser only.

import { scaledSize, IMAGE_MAX_SIDE, IMAGE_QUALITY } from '../lib/flow-image.js';

// Decodes, scales the longest side down to 1600 px, and encodes as WebP (PNG where WebP isn't available).
// Rejects when the file can't be decoded or has no pixels.
export async function encodeImage(file) {
  const bitmap = await createImageBitmap(file);
  try {
    if (!bitmap.width || !bitmap.height) throw new Error('Empty image');
    const { w, h } = scaledSize(bitmap.width, bitmap.height, IMAGE_MAX_SIDE);
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
    let blob = await canvas.convertToBlob({ type: 'image/webp', quality: IMAGE_QUALITY });
    if (blob.type !== 'image/webp') blob = await canvas.convertToBlob({ type: 'image/png' });
    return { blob, type: blob.type, width: w, height: h };
  } finally {
    bitmap.close();
  }
}
