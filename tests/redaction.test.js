import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rectangle,
  validateMasks,
  drawMaskedFrame,
  masksAtTime,
  maskAtPlayhead,
} from '../extension/lib/redaction.js';

test('static/local: review cannot authorize a failed or unbounded OCR path', () => {
  const mask = {
    start: 0,
    end: 3,
    motion: 'sweep',
    keyframes: [{ time: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.1 }],
    tracking: { status: 'lost', reviewed: true, positionCount: 1, lostAt: 0.4 },
  };
  assert.throws(() => validateMasks([mask]), /Export is blocked/);
  for (const failure of ['ambiguous', 'low-confidence', 'missing']) {
    mask.tracking.failure = failure;
    assert.throws(() => validateMasks([mask]), /Export is blocked/);
  }
  mask.tracking.positionCount = 0;
  assert.throws(() => validateMasks([mask]), /No motion generated/);
  mask.tracking.positionCount = 1;
  mask.tracking.endedOnMissing = true;
  mask.endExclusive = true;
  mask.end = 0.4;
  assert.equal(validateMasks([mask])[0].end, 0.4);
  for (const failure of ['ambiguous', 'low-confidence']) {
    mask.tracking.failure = failure;
    assert.throws(() => validateMasks([mask]), /Export is blocked/);
  }
  mask.tracking.failure = 'missing';
  // Extending a disappeared track without new measurements is not safe.
  mask.end = 2;
  assert.throws(() => validateMasks([mask]), /Export is blocked/);
  // Manual paths and a successful stationary-text track are still supported.
  delete mask.tracking;
  assert.equal(validateMasks([mask]).length, 1);
  mask.tracking = { status: 'complete', reviewed: true, positionCount: 3 };
  assert.equal(validateMasks([mask]).length, 1);
  mask.tracking.requiresRerun = true;
  assert.throws(() => validateMasks([mask]), /target text changed/);
});

test('static/local: disappeared text ends at an exclusive timestamp in preview and export', () => {
  const track = {
    start: 0,
    end: 0.8,
    endExclusive: true,
    motion: 'sweep',
    tracking: { reviewed: true },
    keyframes: [{ time: 0, x: 0.1, y: 0.1, width: 0.3, height: 0.1 }],
  };
  for (const masks of [[track], validateMasks([track])]) {
    assert.equal(masksAtTime(masks, 0.79).length, 1);
    assert.equal(masksAtTime(masks, 0.8).length, 0);
    assert.equal(masksAtTime(masks, 1).length, 0);
  }
  assert.throws(() => validateMasks([{ ...track, tracking: { reviewed: false } }]), /Review/);
  const manual = { ...track, endExclusive: false };
  assert.equal(masksAtTime([manual], 0.81).length, 1);
});

test('static/local: new mask starts and anchors at the selected playhead, not zero', () => {
  const box = { x: 0.2, y: 0.3, width: 0.2, height: 0.1 };
  const mask = maskAtPlayhead(box, 7.25, 20);
  assert.equal(mask.start, 7.25);
  assert.equal(mask.end, 20.1);
  assert.deepEqual(mask.keyframes, [{ time: 7.25, ...box }]);
  assert.equal(masksAtTime([mask], 0).length, 0);
  assert.equal(masksAtTime([mask], 7).length, 0);
  assert.equal(masksAtTime([mask], 7.25).length, 1);
  box.x = 0.8;
  assert.equal(mask.keyframes[0].x, 0.2);
});

test('static/local: final-frame placement remains valid and invalid timestamps are refused', () => {
  const box = { x: 0, y: 0, width: 1, height: 1 };
  const last = maskAtPlayhead(box, 10, 10);
  assert.ok(last.end > last.start);
  assert.deepEqual(validateMasks([last]), [last]);
  for (const [time, length] of [
    [-1, 10],
    [NaN, 10],
    [Infinity, 10],
    [1, Infinity],
    [1, -1],
  ]) {
    assert.throws(() => maskAtPlayhead(box, time, length));
  }
});

test('static/local: tracked masks interpolate and separate page segments', () => {
  const track = {
    start: 1,
    end: 3,
    motion: 'linear',
    keyframes: [
      { time: 1, x: 0.1, y: 0.6, width: 0.2, height: 0.1 },
      { time: 3, x: 0.3, y: 0.2, width: 0.4, height: 0.3 },
    ],
  };
  const masks = validateMasks([track]);
  assert.equal(masksAtTime(masks, 0).length, 0);
  assert.equal(masksAtTime(masks, 4).length, 0);
  const middle = masksAtTime(masks, 2)[0];
  assert.ok(Math.abs(middle.x - 0.2) < 0.00001);
  assert.ok(Math.abs(middle.y - 0.4) < 0.00001);
  assert.ok(Math.abs(middle.width - 0.3) < 0.00001);
  track.keyframes[0].x = 0.9;
  assert.equal(masks[0].keyframes[0].x, 0.1);
  assert.throws(() => validateMasks([{ ...track, end: 0 }]));
});

test('static/local: hold keyframes jump instead of sweeping between pages', () => {
  const track = {
    start: 0,
    end: 5,
    motion: 'hold',
    keyframes: [
      { time: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      { time: 2, x: 0.7, y: 0.7, width: 0.2, height: 0.2 },
    ],
  };
  assert.equal(masksAtTime([track], 1)[0].x, 0.1);
  assert.equal(masksAtTime([track], 3)[0].x, 0.7);
  assert.equal(masksAtTime([track], 2).length, 2);
});

test('static/local: redaction rectangles clamp coordinates and support reverse dragging', () => {
  assert.deepEqual(rectangle({ x: 0.8, y: 0.9 }, { x: 0.2, y: 0.1 }), {
    x: 0.2,
    y: 0.1,
    width: 0.6000000000000001,
    height: 0.8,
  });
  assert.deepEqual(rectangle({ x: -1, y: -1 }, { x: 2, y: 2 }), {
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  });
  const masks = [{ x: 0, y: 0, width: 1, height: 1 }];
  const copy = validateMasks(masks);
  masks[0].width = 0;
  assert.equal(copy[0].width, 1, 'export mask snapshot must not follow edits');
});

test('static/local: malformed or excessive masks fail closed', () => {
  for (const value of [
    null,
    [{ x: NaN, y: 0, width: 1, height: 1 }],
    [{ x: 0, y: 0, width: -1, height: 1 }],
    [{ x: 0.9, y: 0, width: 0.2, height: 1 }],
    Array(51).fill({ x: 0, y: 0, width: 1, height: 1 }),
  ]) {
    assert.throws(() => validateMasks(value));
  }
});

test('static/local: source frame is drawn before opaque outward-rounded masks', () => {
  const calls = [];
  const context = {
    canvas: { width: 100, height: 100 },
    fillRect(...args) {
      calls.push(['fill', this.fillStyle, ...args]);
    },
    drawImage() {
      calls.push(['source']);
    },
  };
  drawMaskedFrame(context, { readyState: 2 }, [
    { x: 0.101, y: 0.202, width: 0.301, height: 0.402 },
  ]);
  assert.deepEqual(calls, [
    ['fill', '#000', 0, 0, 100, 100],
    ['source'],
    ['fill', '#000', 8, 18, 35, 45],
  ]);
});
