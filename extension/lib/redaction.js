import { validateMasks } from './redaction-validation.js';
import { masksAtTime } from './redaction-timeline.js';
export { validateMasks, masksAtTime };
export { mediaEvent } from './media-event.js';

export function rectangle(from, to) {
  const clamp = (n) => Math.max(0, Math.min(1, n));
  const x = clamp(Math.min(from.x, to.x));
  const y = clamp(Math.min(from.y, to.y));
  return {
    x,
    y,
    width: clamp(Math.max(from.x, to.x)) - x,
    height: clamp(Math.max(from.y, to.y)) - y,
  };
}

export function maskAtPlayhead(box, time, clipDuration) {
  if (!Number.isFinite(time) || time < 0 || !Number.isFinite(clipDuration) || clipDuration < 0) {
    throw new Error('A valid playhead time and clip duration are required.');
  }
  const position = validateMasks([{ x: box.x, y: box.y, width: box.width, height: box.height }])[0];
  return {
    start: time,
    // Keep a nonempty interval even on the final frame or imprecisely indexed WebM.
    end: Math.max(clipDuration, time) + 0.1,
    motion: 'linear',
    keyframes: [{ time, ...position }],
  };
}

export function drawMaskedFrame(context, video, masks, time = video.currentTime || 0) {
  const { width, height } = context.canvas;
  context.fillStyle = '#000';
  context.fillRect(0, 0, width, height);
  if (video.readyState >= 2 || video.nodeName === 'CANVAS')
    context.drawImage(video, 0, 0, width, height);
  context.fillStyle = '#000';
  for (const box of masksAtTime(masks, time)) {
    // Round outward and add two pixels of safety padding at the mask boundary.
    const left = Math.max(0, Math.floor(box.x * width) - 2);
    const top = Math.max(0, Math.floor(box.y * height) - 2);
    const right = Math.min(width, Math.ceil((box.x + box.width) * width) + 2);
    const bottom = Math.min(height, Math.ceil((box.y + box.height) * height) + 2);
    context.fillRect(left, top, right - left, bottom - top);
  }
}

export async function exportRedacted(options) {
  const { exportTimestamped } = await import('./timestamp-export.js');
  return exportTimestamped(options);
}
