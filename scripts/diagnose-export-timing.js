import { observeExportTiming } from './lib/export-timing-observer.js';
// Local UI-only timing diagnostic. Covers the entire frame; not text-redaction proof.
import { chromium, expect } from '@playwright/test';
import { resolve, join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
const [input, out] = process.argv.slice(2);
if (!input || !out) throw new Error('INPUT OUTPUT required');
const directory = resolve(out),
  extension = resolve('extension');
await mkdir(directory, { recursive: true });
const context = await chromium.launchPersistentContext(join(directory, 'profile'), {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
try {
  await context.route(/^https?:\/\//, (route) => route.abort());
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const page = await context.newPage();
  await page.addInitScript(observeExportTiming);
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/recorder.html`);
  await expect(page.locator('#start')).toBeEnabled({ timeout: 20000 });
  await page.locator('#import-video-file').setInputFiles(resolve(input));
  await expect(page.locator('#import-status')).toContainText('Imported locally', {
    timeout: 60000,
  });
  await page.getByRole('button', { name: 'Redact PII', exact: true }).click();
  await page.locator('#redaction-cover').click();
  await page.locator('#redaction-name').fill('Timing diagnostic');
  if (process.env.DIAG_KEEP_AUDIO) await page.locator('#redaction-mute').uncheck();
  if (process.env.DIAG_HELD_FRAME)
    await page.evaluate(() => {
      HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0;
      HTMLVideoElement.prototype.cancelVideoFrameCallback = () => {};
    });
  await page.locator('#redaction-export').click();
  try {
    await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 60000 });
  } catch (error) {
    const failure = await page.evaluate(async () => ({
      events: window.exportTiming,
      status: document.getElementById('redaction-status').textContent,
      bytes: Array.from(new Uint8Array(await new Blob(window.observedChunks).arrayBuffer())),
    }));
    const { bytes, ...details } = failure;
    await writeFile(join(directory, 'timing-failure.json'), JSON.stringify(details, null, 2));
    await writeFile(join(directory, 'unpublished-encoder-output.mp4'), Buffer.from(bytes));
    console.log(JSON.stringify(details));
    throw error;
  }
  const result = await page.evaluate(() => ({
    duration: document.querySelector('#review-player').duration,
    events: window.exportTiming,
  }));
  await writeFile(join(directory, 'timing.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  await page.locator('#review-approve').click();
  const download = page.waitForEvent('download');
  await page
    .locator('.recording-card')
    .filter({ has: page.getByRole('heading', { name: 'Timing diagnostic', exact: true }) })
    .getByRole('button', { name: 'Download', exact: true })
    .click();
  await (await download).saveAs(join(directory, 'timing.mp4'));
} finally {
  await context.close();
}
