import { trackingBlockReason } from './tracking-state.js';

export function validateMasks(masks) {
  if (!Array.isArray(masks) || masks.length > 50)
    throw new Error('Use at most 50 redaction boxes.');
  return masks.map((mask) => {
    const trackingProblem = trackingBlockReason(mask);
    if (trackingProblem) throw new Error(trackingProblem);
    if (mask.tracking && (mask.tracking.reviewed !== true || mask.tracking.requiresRerun))
      throw new Error('Review and acknowledge each automatic track before exporting.');
    if (mask.keyframes) {
      if (
        !Number.isFinite(mask.start) ||
        !Number.isFinite(mask.end) ||
        mask.start < 0 ||
        mask.end <= mask.start ||
        !['linear', 'hold', 'sweep'].includes(mask.motion) ||
        !Array.isArray(mask.keyframes) ||
        !mask.keyframes.length ||
        mask.keyframes.length > 5000
      )
        throw new Error('Invalid tracked redaction segment.');
      let previous = -1;
      const keyframes = mask.keyframes.map((frame) => {
        if (!Number.isFinite(frame.time) || frame.time < 0 || frame.time <= previous)
          throw new Error('Keyframes must have distinct increasing times.');
        previous = frame.time;
        return {
          time: frame.time,
          ...validateMasks([
            { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
          ])[0],
        };
      });
      return {
        start: mask.start,
        end: mask.end,
        ...(mask.endExclusive ? { endExclusive: true } : {}),
        motion: mask.motion,
        keyframes,
      };
    }
    const { x, y, width, height } = mask;
    if (
      ![x, y, width, height].every(Number.isFinite) ||
      x < 0 ||
      y < 0 ||
      width <= 0 ||
      height <= 0 ||
      x + width > 1.000001 ||
      y + height > 1.000001
    )
      throw new Error('Invalid redaction box.');
    return { x, y, width, height };
  });
}
