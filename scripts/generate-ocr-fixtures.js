// Optional fixture regeneration only; ordinary tests do not require FFmpeg.
// These clips contain synthetic text, never screen recordings or user data.
import { mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

await mkdir('tests/fixtures', { recursive: true });
const mono =
  process.platform === 'win32'
    ? "fontfile='C\\:/Windows/Fonts/consola.ttf'"
    : "fontfile='/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'";
const sans =
  process.platform === 'win32'
    ? "fontfile='C\\:/Windows/Fonts/arial.ttf'"
    : "fontfile='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'";
for (const disappear of [false, true]) {
  if (process.argv.includes('--occurrences-only')) continue;
  const before = disappear ? 'lt(t,0.7)' : 'lt(t,0.65)';
  const filters = [
    `drawtext=${mono}:text='user42@test.io':fontsize=24:fontcolor=0xc8102e:x=84:y=188-25*t:enable='${before}'`,
  ];
  if (!disappear)
    filters.push(
      `drawtext=${sans}:text='user42@test.io':fontsize=20:fontcolor=0x1450c8:x=334:y=42:enable='gte(t,0.65)'`,
    );
  const result = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=white:s=640x360:r=30:d=1.5',
      '-vf',
      filters.join(','),
      '-c:v',
      'libvpx',
      '-b:v',
      '1M',
      `tests/fixtures/ocr-${disappear ? 'disappearing' : 'moving'}.webm`,
    ],
    { stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Fixture encoder exited ${result.status}.`);
}
const occurrences = spawnSync(
  'ffmpeg',
  [
    '-hide_banner',
    '-loglevel',
    'error',
    '-n',
    '-f',
    'lavfi',
    '-i',
    'color=c=0x202020:s=640x360:r=30:d=5',
    '-vf',
    [
      `drawtext=${sans}:text='Example Person':fontsize=24:fontcolor=white:x=80:y=100-20*t:enable='lt(t,1.1)'`,
      `drawtext=${sans}:text='Example Person':fontsize=16:fontcolor=0x686868:x=80:y=145-20*t:enable='lt(t,1.1)'`,
      `drawtext=${sans}:text='Example Person':fontsize=20:fontcolor=white:x=370:y=200:enable='gte(t,3.5)'`,
    ].join(','),
    '-c:v',
    'libvpx',
    '-b:v',
    '1M',
    'tests/fixtures/ocr-occurrences.webm',
  ],
  { stdio: 'inherit' },
);
if (occurrences.error) throw occurrences.error;
if (occurrences.status !== 0) throw new Error(`Fixture encoder exited ${occurrences.status}.`);
console.log('Generated deterministic synthetic OCR fixture clips.');
