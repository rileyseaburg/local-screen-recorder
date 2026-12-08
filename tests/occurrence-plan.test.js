import { test } from 'node:test';
import assert from 'node:assert/strict';
import { occurrencePlan, enhanceText } from '../extension/lib/occurrence-plan.js';
import { validateMasks, masksAtTime } from '../extension/lib/redaction.js';

const options = { duration: 10, interval: 0.5, width: 1000, height: 800 };
const match = (x, y = 0.3) => ({ confidence: 90, box: { x, y, width: 0.1, height: 0.03 } });
test('occurrence search covers duplicates, creates moving keyframes, and requires review', () => {
  const masks = occurrencePlan(
    [
      { time: 0, matches: [match(0.1), match(0.6)] },
      { time: 0.5, matches: [match(0.12), match(0.62)] },
      { time: 1, matches: [match(0.15), match(0.65)] },
    ],
    options,
  );
  assert.equal(masks.length, 2);
  for (const mask of masks) {
    assert.equal(mask.keyframes.length, 3);
    assert.equal(mask.tracking.positionCount, 3);
    assert.equal(mask.motion, 'sweep');
    assert.throws(() => validateMasks([mask]), /Review and acknowledge/);
    mask.tracking.reviewed = true;
  }
  assert.equal(validateMasks(masks).length, 2);
  assert.equal(masksAtTime(masks, 1).length, 2);
  assert.equal(masksAtTime(masks, 2).length, 0);
  assert(!JSON.stringify(masks).includes('confidence'));
});
test('absent frames do not stop search; later text gets a new timed segment', () => {
  const masks = occurrencePlan(
    [
      { time: 0, matches: [match(0.1)] },
      { time: 0.5, matches: [] },
      { time: 1, matches: [] },
      { time: 5, matches: [match(0.1)] },
    ],
    options,
  );
  assert.equal(masks.length, 2);
  assert.equal(masksAtTime(masks, 3).length, 0);
  assert.equal(masksAtTime(masks, 5).length, 1);
});
test('occurrence masks pad outward, clamp edges and enforce segment count', () => {
  const masks = occurrencePlan([{ time: 0, matches: [match(0, 0)] }], options);
  assert.equal(masks[0].start, 0);
  assert.equal(masks[0].keyframes[0].x, 0);
  assert(masks[0].keyframes[0].width > 0.1);
  assert.throws(
    () =>
      occurrencePlan([{ time: 0, matches: Array.from({ length: 51 }, () => match(0)) }], options),
    /50/,
  );
  assert.deepEqual(occurrencePlan([{ time: 0, matches: [] }], options), []);
  assert.throws(() => occurrencePlan([], { ...options, interval: 0 }), /Invalid/);
});
test('adaptive contrast brings faint text on a dark background to black ink', () => {
  const width = 40,
    height = 40;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data.set([30, 30, 30, 255], i * 4);
  }
  data.set([70, 70, 70, 255], (20 * width + 20) * 4);
  enhanceText({ width, height, data });
  assert.deepEqual(
    [...data.slice((20 * width + 20) * 4, (20 * width + 20) * 4 + 4)],
    [0, 0, 0, 255],
  );
  assert.deepEqual([...data.slice(0, 4)], [255, 255, 255, 255]);
});
