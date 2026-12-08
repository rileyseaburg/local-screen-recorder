import { findTextOccurrences } from './text-matching.js';
import { enhanceText } from './text-contrast.js';
import { overlaps } from './occurrence-regions.js';

// One worker owns its canvas. Cache only byte-identical crops; never positions.
export function createCropRecovery(width, height, target, cache) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return async (video, sample, region, ocr) => {
    const left = Math.floor(region.x * width),
      top = Math.floor(region.y * height);
    const w = Math.min(width - left, Math.ceil(region.width * width));
    const h = Math.min(height - top, Math.ceil(region.height * height));
    const scale = Math.min(3, 3200 / Math.max(w, h));
    canvas.width = Math.ceil(w * scale);
    canvas.height = Math.ceil(h * scale);
    ctx.drawImage(video, left, top, w, h, 0, 0, canvas.width, canvas.height);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const hash = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', image.data)),
      (b) => b.toString(16).padStart(2, '0'),
    ).join('');
    const key = `${canvas.width}:${canvas.height}:${hash}`;
    let recognition = cache.get(key);
    if (!recognition) {
      recognition = (async () => {
        // Raw crops preserve faint anti-aliased strokes; enhance only as a retry.
        let matches = findTextOccurrences(await ocr.recognize(canvas, '6'), target);
        if (!matches.length) {
          ctx.putImageData(enhanceText(image), 0, 0);
          matches = findTextOccurrences(await ocr.recognize(canvas, '6'), target);
        }
        return matches;
      })();
      cache.set(key, recognition);
    }
    for (const { bbox: b, confidence } of await recognition) {
      if (b.x0 < 0 || b.y0 < 0 || b.x1 > canvas.width || b.y1 > canvas.height) continue;
      const box = {
        x: (left + (b.x0 * w) / canvas.width) / width,
        y: (top + (b.y0 * h) / canvas.height) / height,
        width: ((b.x1 - b.x0) * w) / canvas.width / width,
        height: ((b.y1 - b.y0) * h) / canvas.height / height,
      };
      if (!sample.matches.some((match) => overlaps(box, match.box)))
        sample.matches.push({ box, confidence });
    }
  };
}
