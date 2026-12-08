import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { saveReviewFrames } from './proof-review-frames.js';

export async function proveExport(session, directory, count, duration) {
  const { page, record, approval } = session;
  await approval('approve-preview');
  for (let i = 0; i < count; i++) {
    await page.locator('#redaction-track').selectOption(String(i));
    await page.locator('#redaction-auto-review').click();
  }
  await page.locator('#redaction-name').fill('Extension UI redacted recording');
  await page.locator('#redaction-export').click();
  await record('UI Create redacted MP4');
  await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 600_000 });
  await saveReviewFrames(page, directory, duration);
  await record('Encoded review frames saved');
  await approval('approve-export');
  await page.locator('#review-approve').click();
  const card = page.locator('.recording-card').filter({
    has: page.getByRole('heading', { name: 'Extension UI redacted recording', exact: true }),
  });
  const download = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Download', exact: true }).click();
  const file = join(directory, 'extension-ui-redacted.mp4');
  await (await download).saveAs(file);
  await record('UI Download', {
    outputSha256: createHash('sha256')
      .update(await readFile(file))
      .digest('hex'),
  });
}
