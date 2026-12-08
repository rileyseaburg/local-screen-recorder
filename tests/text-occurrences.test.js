import test from 'node:test';
import assert from 'node:assert/strict';
import { findTextOccurrences, locateText } from '../extension/lib/text-matching.js';

test('static/local: scan keeps duplicates while single-target tracking rejects ambiguity', () => {
  const word = (text, x, y) => ({
    text,
    confidence: 90,
    bbox: { x0: x, y0: y, x1: x + 30, y1: y + 10 },
  });
  const data = {
    lines: [
      { words: [word('Sample', 10, 20), word('Name', 45, 20)] },
      { words: [word('Sample', 10, 60), word('Name', 45, 60)] },
    ],
  };
  assert.deepEqual(
    findTextOccurrences(data, 'Sample Name').map(({ bbox }) => bbox.y0),
    [20, 60],
  );
  assert.equal(locateText(data, 'Sample Name', 100, 100).failure, 'ambiguous');
  assert.equal(findTextOccurrences(data, 'Different Name').length, 0);
});

test('static/local: scan refuses empty target and skips invalid bounds', () => {
  assert.throws(() => findTextOccurrences({}, ''), /between 1 and 256/);
  assert.deepEqual(
    findTextOccurrences({ words: [{ text: 'Sample', confidence: 90 }] }, 'Sample'),
    [],
  );
});
