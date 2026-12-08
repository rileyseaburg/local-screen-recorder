import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grayscale, createTemplate, findTemplate } from '../extension/lib/pixel-tracker.js';
import { validateMasks } from '../extension/lib/redaction.js';

const width = 120,
  height = 90,
  w = 24,
  h = 16;
const pattern = new Uint8Array(w * h);
let seed = 421;
for (let i = 0; i < pattern.length; i++) {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  pattern[i] = seed & 0x80000000 ? 30 : 210;
}
function frame(points) {
  const data = new Uint8Array(width * height).fill(140);
  for (const [x, y] of points)
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) data[(y + j) * width + x + i] = pattern[j * w + i];
  return data;
}
const region = { x: 30 / width, y: 35 / height, width: w / width, height: h / height };

test('static/local: pixel matching follows the original region rather than a fixed box', () => {
  const template = createTemplate(frame([[30, 35]]), width, height, region);
  const result = findTemplate(frame([[38, 23]]), width, height, template, { x: 30, y: 35 });
  assert.equal(result.accepted, true);
  assert.equal(result.x, 38);
  assert.equal(result.y, 23);
  assert.ok(result.score > 0.99);
});

test('static/local: disappearing and duplicated targets are not silently accepted', () => {
  const template = createTemplate(frame([[30, 35]]), width, height, region);
  assert.equal(findTemplate(frame([]), width, height, template, { x: 30, y: 35 }).accepted, false);
  const ambiguous = findTemplate(
    frame([
      [15, 12],
      [60, 55],
    ]),
    width,
    height,
    template,
    { x: 30, y: 35 },
  );
  assert.equal(ambiguous.accepted, false);
  assert.match(ambiguous.reason, /More than one/);
  assert.throws(() => createTemplate(frame([]), width, height, region), /too little visual detail/);
});

test('static/local: grayscale conversion and mandatory automatic-track review', () => {
  assert.deepEqual(
    [...grayscale(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]))],
    [0, 255],
  );
  const track = {
    start: 0,
    end: 1,
    motion: 'linear',
    keyframes: [{ time: 0, ...region }],
    tracking: { status: 'complete', reviewed: false },
  };
  assert.throws(() => validateMasks([track]), /Review and acknowledge/);
  track.tracking.reviewed = true;
  assert.equal(validateMasks([track])[0].keyframes.length, 1);
});
