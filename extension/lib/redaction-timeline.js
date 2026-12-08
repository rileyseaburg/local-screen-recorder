// Shared by rendering and the editor's temporal coverage feedback.
export function isMaskActive(mask, time) {
  return (
    !mask.keyframes ||
    !(time < mask.start - 0.05 || (mask.endExclusive ? time >= mask.end : time > mask.end + 0.05))
  );
}

export function masksAtTime(masks, time) {
  const result = [];
  for (const mask of masks) {
    if (!mask.keyframes) {
      result.push(mask);
      continue;
    }
    // Conservative overlap at segment boundaries reduces one-frame edge misses.
    if (!isMaskActive(mask, time)) continue;
    const frames = mask.keyframes;
    const next = frames.findIndex((frame) => frame.time > time);
    if (next === 0) {
      result.push(frames[0]);
      continue;
    }
    if (next === -1) {
      result.push(frames.at(-1));
      if (mask.motion === 'hold' && frames.length > 1 && time - frames.at(-1).time <= 0.05)
        result.push(frames.at(-2));
      continue;
    }
    const left = frames[next - 1],
      right = frames[next];
    if (mask.motion === 'sweep') {
      // Cover the space between adjacent OCR detections, not assumed smooth motion.
      const x = Math.min(left.x, right.x),
        y = Math.min(left.y, right.y);
      result.push({
        x,
        y,
        width: Math.max(left.x + left.width, right.x + right.width) - x,
        height: Math.max(left.y + left.height, right.y + right.height) - y,
      });
    } else if (mask.motion === 'hold') {
      result.push(left);
      if (Math.abs(right.time - time) <= 0.05) result.push(right);
    } else {
      const fraction = (time - left.time) / (right.time - left.time);
      result.push(
        Object.fromEntries(
          ['x', 'y', 'width', 'height'].map((key) => [
            key,
            left[key] + (right[key] - left[key]) * fraction,
          ]),
        ),
      );
    }
    if (mask.motion === 'hold' && next > 1 && time - left.time <= 0.05)
      result.push(frames[next - 2]);
  }
  return result;
}
