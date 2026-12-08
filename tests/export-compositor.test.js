import test from 'node:test';
import assert from 'node:assert/strict';
import { createExportCompositor } from '../extension/lib/export-compositor.js';

test('mocked local: compositor uses source timestamps and only returns masked canvases', () => {
  const original = globalThis.document;
  const contexts = [];
  globalThis.document = {
    createElement() {
      const canvas = { nodeName: 'CANVAS' };
      const ctx = {
        canvas,
        fills: [],
        fillRect(...args) {
          this.fills.push(args);
        },
        drawImage() {},
      };
      canvas.getContext = () => ctx;
      contexts.push(ctx);
      return canvas;
    },
  };
  try {
    const controller = new AbortController();
    const masks = [
      {
        start: 1,
        end: 2,
        endExclusive: true,
        motion: 'hold',
        keyframes: [{ time: 1, x: 0.1, y: 0.2, width: 0.3, height: 0.4 }],
      },
    ];
    const compositor = createExportCompositor(
      { displayWidth: 100, displayHeight: 80 },
      masks,
      controller.signal,
    );
    const options = compositor.videoOptions({}, 1);
    assert.deepEqual(compositor.videoOptions({}, 2), { discard: true });
    assert.equal(options.forceTranscode, true);
    const sample = (timestamp) => ({
      timestamp,
      draw(ctx) {
        assert.equal(ctx, contexts[1]);
      },
    });
    const result = options.process(sample(1.5));
    assert.equal(result, contexts[0].canvas);
    assert.equal(result.width, 100);
    assert.equal(result.height, 80);
    assert.equal(contexts[0].fills.length, 2); // Background plus timed mask.
    contexts[0].fills.length = 0;
    options.process(sample(2));
    assert.equal(contexts[0].fills.length, 1); // Exclusive boundary removes mask.
    assert.equal(compositor.frameCount, 2);
    controller.abort();
    assert.throws(() => options.process(sample(3)), { name: 'AbortError' });
  } finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  }
});
