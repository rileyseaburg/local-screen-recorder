import { expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';

// Decode the downloaded file outside Chromium, independently of preview state.
export async function verifyDefaultFile(file, info) {
  const probe = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,width,height:format=duration',
      '-of',
      'json',
      file,
    ],
    { encoding: 'utf8' },
  );
  expect(probe.status, probe.stderr).toBe(0);
  const media = JSON.parse(probe.stdout);
  expect(media.streams).toEqual([{ codec_type: 'video', width: 640, height: 360 }]);
  expect(Math.abs(Number(media.format.duration) - 1.5)).toBeLessThan(0.1);
  const frames = [];
  for (const time of [0.1, 1.4]) {
    const decoded = spawnSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-ss',
        String(time),
        '-i',
        file,
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        'pipe:1',
      ],
      { maxBuffer: 2 * 1024 ** 2 },
    );
    expect(decoded.status, decoded.stderr.toString()).toBe(0);
    const pixels = decoded.stdout;
    expect(pixels.length).toBe(640 * 360 * 3);
    let coloredText = 0,
      white = 0,
      black = 0,
      left = 640;
    for (let i = 0; i < pixels.length; i += 3) {
      const [r, g, b] = pixels.subarray(i, i + 3);
      if ((r > 110 && g < 70 && b < 100) || (b > 110 && r < 70 && g < 130)) coloredText++;
      if (Math.min(r, g, b) > 240) white++;
      if (Math.max(r, g, b) < 35) {
        black++;
        left = Math.min(left, (i / 3) % 640);
      }
    }
    frames.push({ time, coloredText, white, black, left });
  }
  await writeFile(
    info.outputPath('default-encoded-pixels.json'),
    JSON.stringify({ level: 'mocked local', decoder: 'ffmpeg', media, frames }, null, 2),
  );
  for (const frame of frames) {
    expect(frame.coloredText).toBe(0);
    expect(frame.white).toBeGreaterThan(640 * 360 * 0.8);
    expect(frame.black).toBeGreaterThan(1000);
  }
  expect(frames[0].left).toBeLessThan(150);
  expect(frames[1].left).toBeGreaterThan(300);
}
