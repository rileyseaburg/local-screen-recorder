import { chromium, expect } from '@playwright/test';
import { resolve, join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { createProofArtifacts } from './proof-artifacts.js';

// Own the isolated browser and diagnostics; never use the personal profile.
export async function openProofSession(directory) {
  const extension = resolve('extension');
  const context = await chromium.launchPersistentContext(join(directory, 'profile'), {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1440, height: 1100 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const errors = [],
    requests = [];
  const log = createProofArtifacts(directory);
  try {
    await context.route(/^https?:\/\//, (route) => {
      requests.push(new URL(route.request().url()).origin);
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`chrome-extension://${new URL(worker.url()).host}/recorder.html`);
    await expect(page.locator('#start')).toBeEnabled({ timeout: 20_000 });
    return {
      page,
      record: log.record,
      approval: log.approval,
      async finish(details) {
        expect(errors).toEqual([]);
        expect(requests).toEqual([]);
        await log.saveResult({ level: 'static/local', ...details, errors, requests });
      },
      async close() {
        await context.close();
        await writeFile(
          join(directory, 'diagnostics.json'),
          JSON.stringify({ errors, requests }, null, 2),
        );
      },
    };
  } catch (error) {
    await context.close();
    await writeFile(
      join(directory, 'diagnostics.json'),
      JSON.stringify({ errors, requests }, null, 2),
    );
    throw error;
  }
}
