import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeText,
  findTextOccurrences,
  locateText,
  recognizeTextAtScales,
  trackRecognizedText,
} from '../extension/lib/text-matching.js';
import { masksAtTime, validateMasks } from '../extension/lib/redaction.js';

const word = (text, x0 = 10, y0 = 20, width = 140, confidence = 95) => ({
  text,
  confidence,
  bbox: { x0, y0, x1: x0 + width, y1: y0 + 20 },
});
const data = (...lines) => ({
  blocks: [{ paragraphs: [{ lines: lines.map((words) => ({ words })) }] }],
});

test('static/local: text identity ignores OCR spacing/case but retains meaningful punctuation', () => {
  assert.equal(normalizeText(' User42 @ Test.IO '), 'user42@test.io');
  assert.notEqual(normalizeText('user42@test.io'), normalizeText('user43@test.io'));
  assert.notEqual(normalizeText('a.b@test.io'), normalizeText('ab@test.io'));
  const split = data([
    word('user42', 10, 20, 55),
    word('@', 65, 20, 12),
    word('test.io', 77, 20, 50),
  ]);
  assert.equal(findTextOccurrences(split, 'user42@test.io').length, 1);
});

test('static/local: OCR matching follows content far away with resized bounds, not the old patch', () => {
  const frame = data([word('wrong@test.io', 10, 20)], [word('user42@test.io', 700, 400, 220)]);
  const result = locateText(frame, 'user42@test.io', 1000, 600);
  assert.equal(result.accepted, true);
  assert.ok(result.box.x > 0.69);
  assert.ok(result.box.width > 0.22);
});

test('static/local: missing, duplicated, low-confidence, and mismatched text stop rather than guess', () => {
  for (const frame of [
    data([word('user43@test.io')]),
    data([word('user42@test.io')], [word('user42@test.io', 200)]),
    data([word('user42@test.io', 10, 20, 140, 40)]),
  ]) {
    assert.equal(locateText(frame, 'user42@test.io', 1000, 600).accepted, false);
  }
});

test('mocked local: content tracking scans every sampled frame and returns only coordinates', async () => {
  const result = await trackRecognizedText({
    target: 'user42@test.io',
    start: 1,
    end: 1.4,
    recognizeFrame: async (time) => ({
      data: data([word('user42@test.io', 10 + (time - 1) * 1500)]),
      width: 1000,
      height: 600,
    }),
  });
  assert.equal(result.status, 'complete');
  assert.ok(result.keyframes.at(-1).x > 0.5);
  assert.ok(!JSON.stringify(result).includes('user42'));
  const lost = await trackRecognizedText({
    target: 'user42@test.io',
    start: 1,
    end: 1.4,
    recognizeFrame: async (time) => ({
      data: time > 1 ? data() : data([word('user42@test.io')]),
      width: 1000,
      height: 600,
    }),
  });
  assert.equal(lost.status, 'lost');
  assert.equal(lost.keyframes.length, 1);
});

test('mocked local: OCR scale retry retains exact identity/confidence and never retries ambiguity', async () => {
  const calls = [];
  const result = await recognizeTextAtScales({
    target: 'user42@test.io',
    scales: [2, 1, 3],
    recognize: async (scale) => {
      calls.push(scale);
      return {
        width: 1000,
        height: 600,
        data: data([word(scale === 1 ? 'user42@test.io' : 'userd42@test.io')]),
      };
    },
  });
  assert.deepEqual(calls, [2, 1]);
  assert.equal(locateText(result.data, 'user42@test.io', 1000, 600).accepted, true);
  calls.length = 0;
  const duplicate = await recognizeTextAtScales({
    target: 'user42@test.io',
    scales: [2, 1, 3],
    recognize: async (scale) => {
      calls.push(scale);
      return {
        width: 1000,
        height: 600,
        data: data([word('user42@test.io')], [word('user42@test.io', 400)]),
      };
    },
  });
  assert.deepEqual(calls, [2]);
  assert.equal(locateText(duplicate.data, 'user42@test.io', 1000, 600).failure, 'ambiguous');
  const low = await recognizeTextAtScales({
    target: 'user42@test.io',
    scales: [2, 1, 3],
    recognize: async () => ({
      width: 1000,
      height: 600,
      data: data([word('user42@test.io', 10, 20, 140, 40)]),
    }),
  });
  assert.equal(locateText(low.data, 'user42@test.io', 1000, 600).accepted, false);
});

test('mocked local: tracking publishes each matched position before decoding the next frame', async () => {
  const events = [];
  const positions = [];
  const result = await trackRecognizedText({
    target: 'user42@test.io',
    start: 0,
    end: 0.4,
    recognizeFrame: async (time) => {
      events.push(`decode:${time}`);
      return { data: data([word('user42@test.io', 10 + time * 1000)]), width: 1000, height: 600 };
    },
    onProgress: async (progress, frame) => {
      await new Promise((resolve) => setImmediate(resolve));
      events.push(`preview:${frame.time}`);
      positions.push({ progress, frame });
    },
  });
  assert.deepEqual(events, [
    'decode:0',
    'preview:0',
    'decode:0.2',
    'preview:0.2',
    'decode:0.4',
    'preview:0.4',
  ]);
  assert.deepEqual(
    positions.map(({ frame }) => frame),
    result.keyframes,
  );
  assert.equal(positions.at(-1).progress, 1);
  assert.ok(!JSON.stringify(positions).includes('user42'));
});

test('mocked local: cancellation during live preview never decodes another frame', async () => {
  const controller = new AbortController();
  let decoded = 0;
  await assert.rejects(
    trackRecognizedText({
      target: 'user42@test.io',
      start: 0,
      end: 0.4,
      signal: controller.signal,
      recognizeFrame: async () => {
        decoded++;
        return { data: data([word('user42@test.io')]), width: 1000, height: 600 };
      },
      onProgress: () => controller.abort(),
    }),
    { name: 'AbortError' },
  );
  assert.equal(decoded, 1);
});

test('static/local: OCR sweep covers between sampled text positions instead of assuming linear motion', () => {
  const track = {
    start: 0,
    end: 1,
    motion: 'sweep',
    keyframes: [
      { time: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.1 },
      { time: 1, x: 0.7, y: 0.5, width: 0.25, height: 0.2 },
    ],
  };
  validateMasks([track]);
  const [cover] = masksAtTime([track], 0.5);
  assert.equal(cover.x, 0.1);
  assert.equal(cover.y, 0.1);
  assert.ok(cover.width > 0.84);
  assert.ok(cover.height > 0.59);
});
