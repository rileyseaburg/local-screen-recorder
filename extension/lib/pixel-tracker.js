// Conservative local template matcher. Pixel data stays in memory; only accepted
// rectangle positions are returned to the editor. No OCR or network calls.
export function grayscale(rgba) {
  const pixels = new Uint8Array(rgba.length / 4);
  for (let i = 0, p = 0; p < pixels.length; i += 4, p++)
    pixels[p] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  return pixels;
}

export function createTemplate(pixels, width, height, box) {
  const x = Math.max(0, Math.floor(box.x * width));
  const y = Math.max(0, Math.floor(box.y * height));
  const w = Math.min(width - x, Math.ceil(box.width * width));
  const h = Math.min(height - y, Math.ceil(box.height * height));
  if (w < 6 || h < 6) throw new Error('Select a larger region with visible text or edges.');
  const stride = Math.max(1, Math.ceil(Math.sqrt((w * h) / 256)));
  const samples = [];
  let sum = 0;
  for (let dy = 0; dy < h; dy += stride)
    for (let dx = 0; dx < w; dx += stride) {
      const value = pixels[(y + dy) * width + x + dx];
      samples.push({ dx, dy, value });
      sum += value;
    }
  const mean = sum / samples.length;
  let energy = 0;
  for (const sample of samples) {
    sample.centered = sample.value - mean;
    energy += sample.centered ** 2;
  }
  if (energy / samples.length < 36)
    throw new Error(
      'This region has too little visual detail. Include the text and a small border around it.',
    );
  return { x, y, width: w, height: h, samples, energy };
}

export function findTemplate(
  pixels,
  width,
  height,
  template,
  previous,
  { radius = Math.max(40, Math.round(width * 0.1)), minScore = 0.86, minMargin = 0.06 } = {},
) {
  const left = Math.max(0, Math.round(previous.x - radius));
  const right = Math.min(width - template.width, Math.round(previous.x + radius));
  const top = Math.max(0, Math.round(previous.y - radius));
  const bottom = Math.min(height - template.height, Math.round(previous.y + radius));
  const columns = right - left + 1;
  const scores = new Float32Array(Math.max(0, columns * (bottom - top + 1)));
  const count = template.samples.length;
  let best = { x: previous.x, y: previous.y, score: -1 };
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      let sum = 0,
        square = 0,
        correlation = 0;
      for (const sample of template.samples) {
        const value = pixels[(y + sample.dy) * width + x + sample.dx];
        sum += value;
        square += value * value;
        correlation += value * sample.centered;
      }
      const energy = square - (sum * sum) / count;
      const score = energy > 1 ? correlation / Math.sqrt(template.energy * energy) : -1;
      scores[(y - top) * columns + x - left] = score;
      if (score > best.score) best = { x, y, score };
    }
  let second = -1;
  const nearby = Math.max(4, Math.min(template.width, template.height) * 0.6);
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      if (Math.abs(x - best.x) <= nearby && Math.abs(y - best.y) <= nearby) continue;
      second = Math.max(second, scores[(y - top) * columns + x - left]);
    }
  const margin = best.score - second;
  return {
    ...best,
    margin,
    accepted: best.score >= minScore && margin >= minMargin,
    reason:
      best.score < minScore
        ? 'Target changed, disappeared, or moved too far.'
        : margin < minMargin
          ? 'More than one region looks like the target.'
          : null,
  };
}
