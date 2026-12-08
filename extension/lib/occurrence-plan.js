export { enhanceText } from './text-contrast.js';

// Geometry only: never persist recognized text. All exact matches are covered,
// so duplicate names need no guessed identity. Review remains mandatory.
export function occurrencePlan(samples, { duration, interval, width, height }) {
  if (![duration, interval, width, height].every((n) => Number.isFinite(n) && n > 0))
    throw new Error('Invalid occurrence scan dimensions or timing.');
  const lanes = [];
  for (const sample of samples) {
    const used = new Set();
    for (const match of sample.matches) {
      const b = match.box;
      const padX = 12 / width,
        padY = 10 / height;
      const x = Math.max(0, b.x - padX),
        y = Math.max(0, b.y - padY);
      const frame = {
        time: sample.time,
        x,
        y,
        width: Math.min(1, b.x + b.width + padX) - x,
        height: Math.min(1, b.y + b.height + padY) - y,
      };
      let best,
        distance = 0.3;
      for (const lane of lanes) {
        const last = lane.keyframes.at(-1);
        if (used.has(lane) || sample.time - last.time > interval * 3.01) continue;
        const d = Math.hypot(last.x - frame.x, last.y - frame.y);
        if (d < distance) {
          best = lane;
          distance = d;
        }
      }
      if (!best) {
        best = {
          start: Math.max(0, sample.time - interval * 1.5),
          end: 0,
          endExclusive: true,
          motion: 'sweep',
          keyframes: [],
        };
        lanes.push(best);
      }
      best.keyframes.push(frame);
      best.end = Math.min(duration + 0.1, sample.time + interval * 1.5);
      best.tracking = {
        kind: 'text-occurrences',
        status: 'complete',
        reviewed: false,
        method: 'text-ocr',
        positionCount: best.keyframes.length,
        interval,
        samples: best.keyframes.length,
        scanStart: best.start,
        scanEnd: best.end,
      };
      used.add(best);
    }
  }
  if (lanes.length > 50) throw new Error('More than 50 text segments found. Use a shorter clip.');
  return lanes;
}
