// Independent decoded-output checks against previously reviewed source locations.
// This does not provide masks to the extension or use its OCR/planner/exporter.
import { chromium } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { verifyLocalRedaction } from './verify-local-redaction.js';

const [sourceArg, directoryArg, referenceArg] = process.argv.slice(2);
if (!sourceArg || !directoryArg || !referenceArg)
  throw new Error('SOURCE OUTPUT_DIR REVIEWED_SOURCE_SCAN required');
const source = resolve(sourceArg),
  directory = resolve(directoryArg);
const output = join(directory, 'extension-ui-redacted.mp4');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const scan = JSON.parse(await readFile(resolve(referenceArg), 'utf8'));
const sourceHash = digest(await readFile(source));
if (sourceHash !== scan.sha256) throw new Error('Reference is for a different source');
// Manual reference rectangles include empty surrounding card space. Test the
// actual faint name glyph bounds (confirmed independently on the source at 3x,
// diagnostic.json), not the empty padding to their right. OCR reference boxes
// are used unchanged. These expectations are fixed before examining the output.
for (const sample of scan.samples) {
  for (const box of sample.matches) {
    if (box.provenance?.startsWith('manual card-name review')) {
      box.x += 4 / scan.width;
      box.y += 4 / scan.height;
      box.width = 61 / scan.width;
      box.height = 12 / scan.height;
    }
  }
}
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.route(/^https?:\/\//, (route) => route.abort());
  await page.setContent('<input id="local-video-input" type="file">');
  await page.locator('#local-video-input').setInputFiles(output);
  const result = await verifyLocalRedaction(page, scan);
  const probe = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,codec_name,width,height:format=duration,size',
      '-of',
      'json',
      output,
    ],
    { encoding: 'utf8' },
  );
  if (probe.status !== 0) throw new Error(probe.stderr || 'ffprobe failed');
  const media = JSON.parse(probe.stdout);
  const audioAbsent = media.streams.every((stream) => stream.codec_type !== 'audio');
  const durationMatches = Math.abs(result.duration - scan.duration) < 1;
  const report = {
    level: 'static/local',
    sourceHash,
    outputHash: digest(await readFile(output)),
    ...result,
    media,
    audioAbsent,
    durationMatches,
    limitation:
      'Checks known source occurrences at sampled times, not every video frame or unknown PII.',
  };
  await writeFile(join(directory, 'independent-pixel-proof.json'), JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({
      checks: result.checks.length,
      failures: result.failures.length,
      audioAbsent,
      durationMatches,
      media,
    }),
  );
  if (!result.checks.length || result.failures.length || !audioAbsent || !durationMatches)
    process.exitCode = 1;
} finally {
  await browser.close();
}
