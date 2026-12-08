// Synthetic fixture only. Never log user recordings, target strings, or credentials.
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const output = resolve('dist/ocr-diagnosis');
await mkdir(output, { recursive: true });
const extension = resolve('extension');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
try {
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/recorder.html`);
  const bytes = [...(await readFile('tests/fixtures/ocr-moving.webm'))];
  const results = await page.evaluate(async (bytes) => {
    const { createLocalOcr } = await import('./lib/local-ocr.js');
    const { findTextOccurrences } = await import('./lib/text-matching.js');
    const { mediaEvent } = await import('./lib/redaction.js');
    const ocr = await createLocalOcr();
    const video = document.createElement('video');
    video.muted = true;
    document.body.append(video);
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'video/webm' }));
    const loaded = mediaEvent(video, 'loadeddata');
    video.src = url;
    await loaded;
    const results = [];
    try {
      for (const time of [0, 0.4, 0.8, 1.2]) {
        if (time) {
          const sought = mediaEvent(video, 'seeked');
          video.currentTime = time;
          await sought;
        }
        for (const scale of [1, 2, 3]) {
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth * scale;
          canvas.height = video.videoHeight * scale;
          canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
          for (const mode of ['11', '3', '6']) {
            const data = await ocr.recognize(canvas, mode);
            results.push({
              time,
              scale,
              mode,
              text: data.text,
              matches: findTextOccurrences(data, 'user42@test.io'),
            });
          }
        }
      }
    } finally {
      await ocr.close();
      video.remove();
      URL.revokeObjectURL(url);
    }
    return results;
  }, bytes);
  await writeFile(resolve(output, 'readings.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
} finally {
  await context.close();
}
