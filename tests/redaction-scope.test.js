import test from 'node:test';
import assert from 'node:assert/strict';
import { redactionScope } from '../extension/lib/redaction-scope.js';
import { isMaskActive, masksAtTime } from '../extension/lib/redaction-timeline.js';

const box = { x: 0.1, y: 0.2, width: 0.2, height: 0.1 };
const track = {
  start: 148.59,
  end: 159.19,
  endExclusive: true,
  motion: 'sweep',
  keyframes: [{ time: 148.59, ...box }],
};

test('static/local: later email track cannot imply coverage at an earlier playhead', () => {
  const before = structuredClone(track);
  const state = redactionScope([track], 0, 124.7, 311.235);
  assert.equal(state.warning, true);
  assert.equal(state.selectedActive, false);
  assert.match(state.message, /No redaction boxes active here/);
  assert.match(state.message, /148\.59s.*159\.19s only/);
  assert.match(state.selectedRange, /INACTIVE here/);
  assert.equal(state.forwardLabel, 'Track forward from 124.70s only');
  assert.equal(state.jumpTime, 148.59);
  assert.equal(state.canJump, true);
  assert.deepEqual(track, before);
});

test('static/local: coverage follows the renderer at both interval boundaries', () => {
  for (const endExclusive of [false, true]) {
    const mask = { ...track, endExclusive };
    for (const time of [124.7, 148.53, 148.54, 148.59, 150, 159.18, 159.19, 159.25]) {
      const active = masksAtTime([mask], time).length > 0;
      assert.equal(isMaskActive(mask, time), active);
      assert.equal(redactionScope([mask], 0, time, 311.235).selectedActive, active);
    }
  }
  const state = redactionScope([track], 0, 150, 311.235);
  assert.equal(state.warning, false);
  assert.equal(state.canJump, false);
  assert.match(state.message, /1 of 1 boxes active here/);
  assert.match(state.message, /Check every visible copy/);
});

test('static/local: distinguish other active masks from the inactive selection', () => {
  const state = redactionScope([track, box], 0, 124.7, 311.235);
  assert.equal(state.warning, true);
  assert.match(state.message, /1 of 2 boxes active here/);
  assert.match(state.message, /Selected box 1 is inactive/);
  assert.doesNotMatch(state.message, /No redaction boxes active/);
  assert.equal(redactionScope([box], 0, 0, 10).selectedActive, true);
});

test('static/local: empty and deselected states never claim privacy guarantees', () => {
  assert.match(redactionScope([], -1, 0, 10).message, /No redaction boxes\./);
  const state = redactionScope([track], -1, 150, 311.235);
  assert.equal(state.warning, false);
  assert.equal(state.canJump, false);
  assert.match(state.selectedRange, /Select a box/);
  assert.doesNotMatch(state.message, /all private|safe to share/i);
});
