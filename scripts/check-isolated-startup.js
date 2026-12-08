// Diagnose extension startup in a fresh headless profile, never a user's browser.
import { chromium } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

await mkdir('dist', { recursive: true });
const output = await mkdtemp(resolve('dist/isolated-startup-'));
const extension = resolve('extension');
const context = await chromium.launchPersistentContext(resolve(output, 'profile'), {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
try {
  await context.route(/^https?:\/\//, (route) => route.abort());
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/recorder.html`);
  await page
    .waitForFunction(() => document.getElementById('start')?.disabled === false, null, {
      timeout: 15_000,
    })
    .catch((error) => errors.push(error.message));
  const result = await page.evaluate(() => ({
    ready: document.getElementById('start')?.disabled === false,
    notice: document.getElementById('notice')?.textContent,
    title: document.title,
  }));
  const evidence = { ...result, errors, headless: true, profile: resolve(output, 'profile') };
  await writeFile(resolve(output, 'startup.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  console.log(`Evidence: ${output}`);
  if (!result.ready) process.exitCode = 1;
} finally {
  await context.close();
}
