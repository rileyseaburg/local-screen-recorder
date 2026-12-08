import { isMaskActive } from './redaction-timeline.js';

// Describe mask coverage, never claim every piece of private text was found.
export function redactionScope(masks, selected, time, duration) {
  const active = masks.filter((mask) => isMaskActive(mask, time)).length;
  const mask = masks[selected];
  const selectedActive = !!mask && isMaskActive(mask, time);
  const range = mask
    ? `${(mask.start ?? 0).toFixed(2)}s – ${Math.min(mask.end ?? duration, duration).toFixed(2)}s`
    : '';
  let message = !masks.length
    ? 'No redaction boxes. Draw a box or search the whole video for text.'
    : !active
      ? 'No redaction boxes active here. Boxes at other times do not protect this frame.'
      : `${active} of ${masks.length} boxes active here. Check every visible copy of sensitive text.`;
  if (mask && !selectedActive)
    message += ` Selected box ${selected + 1} is inactive here (${range} only).`;
  return {
    message,
    warning: masks.length > 0 && (!active || (!!mask && !selectedActive)),
    selectedActive,
    selectedRange: mask
      ? `Box ${selected + 1}: ${range} · ${selectedActive ? 'active here' : 'INACTIVE here'}`
      : 'Select a box to see its start and end timestamps.',
    forwardLabel: `Track forward from ${time.toFixed(2)}s only`,
    jumpTime: mask ? Math.max(0, Math.min(mask.start ?? 0, duration)) : 0,
    canJump: !!mask && !selectedActive,
  };
}
