import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrameRecognition } from '../extension/lib/occurrence-frame.js';
const target = 'client@example.test';
const data = (text, ...boxes) => ({
  lines: boxes.map((bbox) => ({ words: [{ text, bbox, confidence: 80 }] })),
});
const box = (x, y, w, h) => ({ x0: x, y0: y, x1: x + w, y1: y + h });
function canvasEnvironment(t) {
  const previous = globalThis.document;
  globalThis.document = {
    createElement() {
      const canvas = { width: 0, height: 0 };
      canvas.getContext = () => ({
        drawImage() {},
        putImageData() {},
        getImageData: () => ({
          width: canvas.width,
          height: canvas.height,
          data: new Uint8ClampedArray(canvas.width * canvas.height * 4).fill(130),
        }),
      });
      return canvas;
    },
  };
  t.after(() => (previous ? (globalThis.document = previous) : delete globalThis.document));
}

test('mocked local: raw recognition survives characters corrupted by contrast enhancement', async (t) => {
  canvasEnvironment(t);
  const recognize = createFrameRecognition(100, 50, target, new Map());
  const seen = [];
  const matches = await recognize(
    {},
    {
      async recognize(canvas) {
        seen.push(canvas.width);
        return canvas.width === 200
          ? data(target, box(20, 20, 40, 20))
          : data('cliient@example.test', box(30, 30, 60, 30));
      },
    },
  );
  assert.deepEqual(seen, [200, 300]);
  assert.equal(matches.length, 1);
  assert.deepEqual(matches[0].box, { x: 0.1, y: 0.2, width: 0.2, height: 0.2 });
});

test('mocked local: merge raw and enhanced duplicates without mutating cached results', async (t) => {
  canvasEnvironment(t);
  const recognize = createFrameRecognition(100, 50, target, new Map());
  let calls = 0;
  const ocr = {
    async recognize(canvas) {
      calls++;
      return canvas.width === 200
        ? data(target, box(20, 20, 40, 20))
        : data(target, box(30, 30, 60, 30), box(150, 30, 60, 30));
    },
  };
  const first = await recognize({}, ocr);
  assert.deepEqual(
    first.map((match) => match.box.x),
    [0.1, 0.5],
  );
  const second = await recognize({}, ocr);
  assert.deepEqual(second, first);
  assert.equal(calls, 2);
});
