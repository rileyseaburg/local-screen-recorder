// Opt-in local-file OCR diagnostic only, not end-to-end UI proof. No text logs/uploads.
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
const [input, out, target] = process.argv.slice(2);
if (!input || !out || !target) throw new Error('INPUT OUTPUT_DIR TARGET required');
await mkdir(out, { recursive: true });
const extension = resolve('extension');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
try {
  await context.route(/^https?:\/\//, (r) => r.abort());
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const page = await context.newPage();
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/recorder.html`);
  await page.evaluate(() => {
    const p = document.createElement('input');
    p.type = 'file';
    p.id = 'diagnostic-input';
    document.body.append(p);
  });
  await page.locator('#diagnostic-input').setInputFiles(resolve(input));
  page.on('console', (m) => {
    if (m.text().startsWith('DIAG ')) console.log(m.text());
  });
  const result = await page.evaluate(async (target) => {
    const { withVideo } = await import('./lib/content-track.js');
    const { findTextOccurrences } = await import('./lib/text-matching.js');
    const { enhanceText } = await import('./lib/occurrence-plan.js');
    return withVideo(
      document.getElementById('diagnostic-input').files[0],
      undefined,
      async (v, seek, ocr) => {
        await seek(0);
        const results = [];
        for (const scale of [1.5, 2, 3])
          for (const enhanced of [false, true]) {
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(v.videoWidth * scale);
            canvas.height = Math.round(v.videoHeight * scale);
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            if (enhanced)
              ctx.putImageData(
                enhanceText(ctx.getImageData(0, 0, canvas.width, canvas.height)),
                0,
                0,
              );
            const started = performance.now();
            const data = await ocr.recognize(canvas);
            const matches = findTextOccurrences(data, target).map((m) => ({
              confidence: m.confidence,
              box: {
                x: m.bbox.x0 / scale,
                y: m.bbox.y0 / scale,
                width: (m.bbox.x1 - m.bbox.x0) / scale,
                height: (m.bbox.y1 - m.bbox.y0) / scale,
              },
            }));
            const result = {
              scale,
              enhanced,
              milliseconds: Math.round(performance.now() - started),
              matches,
            };
            results.push(result);
            console.log('DIAG ' + JSON.stringify(result));
          }
        return results;
      },
    );
  }, target);
  await writeFile(resolve(out, 'diagnostic.json'), JSON.stringify(result, null, 2));
} finally {
  await context.close();
}
