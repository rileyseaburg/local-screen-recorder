import { findTextOccurrences } from './text-matching.js';
import { enhanceText } from './text-contrast.js';
import { overlaps } from './occurrence-regions.js';

// Independent worker canvas; recognition can be shared only for identical pixels.
export function createFrameRecognition(width, height, target, cache) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(3, 4608 / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const recognize = async (video, ocr, enhanced) => {
    const factor = enhanced ? scale : Math.min(2, scale);
    canvas.width = Math.round(width * factor);
    canvas.height = Math.round(height * factor);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (enhanced) ctx.putImageData(enhanceText(image), 0, 0);
    const key =
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', image.data)), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('') + `:${canvas.width}:${canvas.height}`;
    let recognition = cache.get(key);
    if (!recognition) {
      recognition = ocr.recognize(canvas).then((data) => findTextOccurrences(data, target));
      cache.set(key, recognition);
    }
    return (await recognition)
      .map(({ bbox: b, confidence }) => ({
        confidence,
        box: {
          x: b.x0 / canvas.width,
          y: b.y0 / canvas.height,
          width: (b.x1 - b.x0) / canvas.width,
          height: (b.y1 - b.y0) / canvas.height,
        },
      }))
      .filter(
        ({ box: b }) =>
          b.x >= 0 &&
          b.y >= 0 &&
          b.width > 0 &&
          b.height > 0 &&
          b.x + b.width <= 1 &&
          b.y + b.height <= 1,
      );
  };
  return async (video, ocr) => {
    // Contrast can help faint text but corrupt otherwise readable glyphs.
    // Union independent exact detections; never substitute fuzzy identity.
    const matches = await recognize(video, ocr, false);
    for (const match of await recognize(video, ocr, true)) {
      if (!matches.some((existing) => overlaps(existing.box, match.box))) matches.push(match);
    }
    return matches;
  };
}
