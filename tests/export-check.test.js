import test from 'node:test';
import assert from 'node:assert/strict';
import { assertExportDuration } from '../extension/lib/export-check.js';

test('encoded duration gate rejects truncated output, including short clips', () => {
  for (const [actual, expected] of [
    [1.69, 4.978],
    [307, 311.235],
    [0, 5],
    [NaN, 5],
    [Infinity, 5],
    [5, NaN],
  ]) {
    assert.throws(() => assertExportDuration(actual, expected), /duration does not match/);
  }
});
test('encoded duration gate allows small container rounding only', () => {
  assert.doesNotThrow(() => assertExportDuration(5.07, 4.978));
  assert.doesNotThrow(() => assertExportDuration(311.355, 311.235));
  assert.throws(() => assertExportDuration(1.6, 1), /duration does not match/);
});
