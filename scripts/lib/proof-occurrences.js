import { expect } from '@playwright/test';
import { saveEditorPreviews } from './proof-previews.js';
import { proveExport } from './proof-export.js';

export async function proveOccurrences(session, target, directory) {
  const { page, record } = session;
  await page.locator('#redaction-find-text').fill(target);
  await page.locator('#redaction-find-all').click();
  await record('UI Find and track all occurrences');
  let last = '';
  const progress = setInterval(async () => {
    const text = await page
      .locator('#redaction-find-status')
      .textContent()
      .catch(() => '');
    if (text !== last) {
      last = text;
      console.log(text);
    }
  }, 15_000);
  try {
    await expect(page.locator('#redaction-find-status')).toContainText('Search finished', {
      timeout: 3_600_000,
    });
  } finally {
    clearInterval(progress);
  }
  const count = await page.locator('#redaction-track option').count();
  await record('UI search finished', {
    count,
    status: await page.locator('#redaction-find-status').textContent(),
  });
  expect(count).toBeGreaterThan(0);
  await expect(page.locator('#redaction-export')).toBeDisabled();
  const duration = await saveEditorPreviews(page, directory, count, record);
  await proveExport(session, directory, count, duration);
}
