import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawMaskLabels } from '../extension/lib/redaction-guides.js';

function context() {
  return {
    canvas: { width: 640, height: 360 },
    labels: [],
    tags: [],
    outlines: [],
    save() {},
    restore() {},
    measureText(text) {
      return { width: text.length * 8 };
    },
    strokeRect(...rect) {
      this.outlines.push({ rect, color: this.strokeStyle });
    },
    fillRect(...rect) {
      this.tags.push({ rect, color: this.fillStyle });
    },
    fillText(text, x, y) {
      this.labels.push({ text, x, y });
    },
  };
}
const fixed = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
const moving = {
  start: 5,
  end: 10,
  motion: 'linear',
  keyframes: [
    { time: 5, x: 0.4, y: 0.4, width: 0.1, height: 0.1 },
    { time: 10, x: 0.8, y: 0.4, width: 0.1, height: 0.1 },
  ],
};

test('static/local: preview numbering matches list order and follows active moving masks', () => {
  const before = context();
  drawMaskLabels(before, [fixed, moving], 0);
  assert.deepEqual(
    before.labels.map((item) => item.text),
    ['1'],
  );
  const middle = context();
  drawMaskLabels(middle, [fixed, moving], 7.5, { selected: 1 });
  assert.deepEqual(
    middle.labels.map((item) => item.text),
    ['1', '2'],
  );
  assert.equal(middle.labels[1].x, 394);
  assert.equal(middle.outlines[1].color, '#d6ef9b');
  assert.equal(middle.tags[1].color, '#d6ef9b');
});

test('static/local: hiding an edited mask preserves other numbers and labels its replacement', () => {
  const preview = context();
  drawMaskLabels(preview, [fixed, moving], 6, {
    selected: 0,
    hiddenIndex: 0,
    draft: fixed,
    draftIndex: 0,
  });
  assert.deepEqual(
    preview.labels.map((item) => item.text),
    ['2', '1'],
  );
  const removed = context();
  drawMaskLabels(removed, [moving], 6);
  assert.deepEqual(
    removed.labels.map((item) => item.text),
    ['1'],
  );
});
