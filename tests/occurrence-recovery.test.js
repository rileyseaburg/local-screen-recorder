import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoveryRegions, overlaps } from '../extension/lib/occurrence-recovery.js';

const match = (x = 0.2, y = 0.3) => ({ box: { x, y, width: 0.1, height: 0.02 } });

test('gap proposals preserve input and do not pretend to be OCR measurements', () => {
  const samples = [
    { time: 0, matches: [match()] },
    { time: 0.5, matches: [] },
    { time: 1, matches: [match()] },
  ];
  const before = structuredClone(samples);
  const regions = recoveryRegions(samples, 1, 1000, 800);
  assert.equal(regions.length, 1);
  assert(regions[0].x < 0.2);
  assert(regions[0].width > 0.1);
  assert.deepEqual(samples, before);
  assert.equal(samples[1].matches.length, 0);
});

test('recovery skips already matched locations but proposes missing duplicate locations', () => {
  const samples = [
    { time: 0, matches: [match(), match(0.6)] },
    { time: 0.5, matches: [match()] },
  ];
  const regions = recoveryRegions(samples, 1, 1000, 800);
  assert.equal(regions.length, 1);
  assert(overlaps(regions[0], match(0.6).box));
  assert(!overlaps(regions[0], match().box));
});

test('recovery crops stay within frame bounds and never bridge a long absence', () => {
  const samples = [
    { time: 0, matches: [match(0, 0), match(0.9, 0.98)] },
    { time: 0.5, matches: [] },
    { time: 4, matches: [] },
  ];
  const regions = recoveryRegions(samples, 1, 1000, 800);
  assert.equal(regions.length, 2);
  for (const b of regions) {
    assert(b.x >= 0 && b.y >= 0);
    assert(b.x + b.width <= 1 && b.y + b.height <= 1);
  }
  assert.deepEqual(recoveryRegions(samples, 2, 1000, 800), []);
});
