// Opt-in local OCR diagnosis; never used to create output masks. No text logs/uploads.
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
const [input, out, target, time, region] = process.argv.slice(2);
if (!region) throw new Error('INPUT OUTPUT_DIR TARGET TIME REGION_JSON required');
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
  const results = await page.evaluate(
    async ({ target, time, region: r }) => {
      const { withVideo } = await import('./lib/content-track.js');
      const { findTextOccurrences } = await import('./lib/text-matching.js');
      const { enhanceText } = await import('./lib/occurrence-plan.js');
      return withVideo(
        document.getElementById('diagnostic-input').files[0],
        undefined,
        async (v, seek, ocr) => {
          await seek(time);
          const results = [];
          for (const scale of [3, 4, 5])
            for (const enhanced of [false, true])
              for (const psm of ['6', '7', '11']) {
                const c = document.createElement('canvas');
                c.width = r.width * scale;
                c.height = r.height * scale;
                const ctx = c.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(v, r.x, r.y, r.width, r.height, 0, 0, c.width, c.height);
                if (enhanced)
                  ctx.putImageData(enhanceText(ctx.getImageData(0, 0, c.width, c.height)), 0, 0);
                const data = await ocr.recognize(c, psm);
                const matches = findTextOccurrences(data, target);
                const result = { scale, enhanced, psm, matches };
                results.push(result);
                console.log('DIAG ' + JSON.stringify(result));
              }
          return results;
        },
      );
    },
    { target, time: Number(time), region: JSON.parse(region) },
  );
  await writeFile(resolve(out, 'diagnostic.json'), JSON.stringify(results, null, 2));
} finally {
  await context.close();
}
