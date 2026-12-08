import { expect } from '@playwright/test';
import { verifyDefaultFile } from './default-file-pixels.js';

// Preserve the actual UI download, then decode it independently of Chromium.
export async function verifyDefaultExport(page, info) {
  await page.locator('#redaction-name').fill('Default whole-video proof');
  await page.locator('#redaction-export').click();
  await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 150_000 });
  await page.locator('#review-approve').click();
  const download = page.waitForEvent('download');
  await page
    .locator('.recording-card')
    .filter({ hasText: 'Default whole-video proof' })
    .getByRole('button', { name: 'Download', exact: true })
    .click();
  const file = info.outputPath('default-whole-video.mp4');
  await (await download).saveAs(file);
  await verifyDefaultFile(file, info);
}
