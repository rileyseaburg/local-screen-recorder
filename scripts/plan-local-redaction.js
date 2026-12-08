// Derive a conservative candidate plan; human/agent review is a separate step.
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { validateMasks } from '../extension/lib/redaction.js';

const directory = resolve(process.argv[2]);
const scan = JSON.parse(await readFile(join(directory, 'scan.json'), 'utf8'));
if (scan.samples.length !== Math.ceil((scan.scanEnd - scan.scanStart) / scan.step))
  throw new Error('Scan is incomplete; refusing to create a plan.');
const detected = scan.samples.filter((sample) => sample.matches.length);
if (!detected.length) throw new Error('No recognized occurrences.');
const margin = scan.step * 1.5;
const groups = [];
for (const sample of detected) {
  let group = groups.at(-1);
  if (!group || sample.time - group.at(-1).time > margin * 2) {
    group = [];
    groups.push(group);
  }
  group.push(sample);
}
function union(matches) {
  const x = Math.max(0, Math.min(...matches.map((box) => box.x)) - 14 / scan.width);
  const y = Math.max(0, Math.min(...matches.map((box) => box.y)) - 12 / scan.height);
  return {
    x,
    y,
    width: Math.min(1, Math.max(...matches.map((box) => box.x + box.width)) + 14 / scan.width) - x,
    height:
      Math.min(1, Math.max(...matches.map((box) => box.y + box.height)) + 12 / scan.height) - y,
  };
}
const masks = groups.map((group) => ({
  start: Math.max(0, group[0].time - margin),
  end: Math.min(scan.duration + 0.1, group.at(-1).time + margin),
  motion: 'sweep',
  keyframes: group.map((sample) => ({
    time: sample.time,
    ...union(
      group
        .filter((near) => Math.abs(near.time - sample.time) <= margin)
        .flatMap((near) => near.matches),
    ),
  })),
}));
validateMasks(masks);
const summary = groups.map((group, index) => ({
  start: masks[index].start,
  end: masks[index].end,
  matchingFrames: group.length,
  maxSimultaneousOccurrences: Math.max(...group.map((sample) => sample.matches.length)),
  bounds: union(group.flatMap((sample) => sample.matches)),
}));
const plan = {
  sha256: scan.sha256,
  duration: scan.duration,
  width: scan.width,
  height: scan.height,
  reviewed: false,
  sampleInterval: scan.step,
  timingMargin: margin,
  limitations: 'Sampled OCR may miss brief appearances. Review transitions before rendering.',
  masks,
};
await writeFile(join(directory, 'candidate-plan.json'), JSON.stringify(plan, null, 2));
await writeFile(join(directory, 'plan-summary.json'), JSON.stringify(summary, null, 2));
console.log(
  JSON.stringify(
    { sampledFrames: scan.samples.length, matchingFrames: detected.length, segments: summary },
    null,
    2,
  ),
);
