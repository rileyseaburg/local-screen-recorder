// Optional deterministic fixture regeneration; never reads real recordings.
// Keep page transitions tied to media timestamps, not MediaRecorder startup.
import { spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
await mkdir('tests/fixtures', { recursive: true });
const result = spawnSync(
  'ffmpeg',
  [
    '-hide_banner',
    '-loglevel',
    'error',
    '-n',
    '-f',
    'lavfi',
    '-i',
    'color=c=0x28503c:s=640x360:r=30:d=2.2',
    '-f',
    'lavfi',
    '-i',
    'color=c=0xf01414:s=80x26:r=30:d=2.2',
    '-f',
    'lavfi',
    '-i',
    'color=c=0xf01414:s=100x26:r=30:d=2.2',
    '-filter_complex',
    "[0:v][1:v]overlay=x=80:y=240-100*t:enable='lt(t,1.2)'[a];[a][2:v]overlay=x=420:y=80:enable='gte(t,1.2)'",
    '-an',
    '-c:v',
    'libvpx',
    '-b:v',
    '1M',
    'tests/fixtures/moving-boxes.webm',
  ],
  { stdio: 'inherit' },
);
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`Fixture encoder exited ${result.status}.`);
