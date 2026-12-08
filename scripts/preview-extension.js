// Opens an isolated, real extension install for manual local checks. No mocked APIs.
// Run `npx playwright install chromium` first. The profile is kept under dist/.
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';

const path = resolve('extension');
const context = await chromium.launchPersistentContext(resolve('dist/preview-profile'), {
  channel: 'chromium',
  headless: false,
  viewport: { width: 1360, height: 1060 },
  args: [
    `--disable-extensions-except=${path}`,
    `--load-extension=${path}`,
    '--window-size=1380,1160',
  ],
});
const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const page = await context.newPage();
await page.goto(`chrome-extension://${id}/recorder.html`);
console.log(`Local extension preview open. Extension ID: ${id}`);
await new Promise((resolve) => context.on('close', resolve));
