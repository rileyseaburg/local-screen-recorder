import { test as base, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { openProofSession } from '../../scripts/lib/proof-session.js';

export { expect };
export const test = base.extend({
  editor: async ({}, use, info) => {
    const id = createHash('sha256').update(info.testId).digest('hex').slice(0, 12);
    const directory = resolve(info.project.outputDir, 'scope-profiles', `${id}-${info.retry}`);
    await mkdir(directory, { recursive: true });
    const session = await openProofSession(directory);
    const { page } = session;
    await page.context().tracing.start({ screenshots: true, snapshots: true, sources: true });
    try {
      await page
        .locator('#import-video-file')
        .setInputFiles(resolve('tests/fixtures/ocr-moving.webm'));
      await expect(page.locator('#import-status')).toContainText('Imported locally');
      await page.getByRole('button', { name: 'Redact PII', exact: true }).click();
      await seek(page, 0.9);
      await page.locator('#redaction-new').click();
      await page.locator('#redaction-canvas').scrollIntoViewIfNeeded();
      await page.locator('#redaction-canvas').hover();
      await page.mouse.wheel(0, -1000);
      await page.waitForTimeout(250);
      const b = await page.locator('#redaction-canvas').boundingBox();
      await page.mouse.move(b.x + (b.width * 330) / 640, b.y + (b.height * 35) / 360);
      await page.mouse.down();
      await page.mouse.move(b.x + (b.width * 520) / 640, b.y + (b.height * 75) / 360, { steps: 8 });
      await page.mouse.up();
      await expect(page.locator('#redaction-track option')).toHaveCount(1);
      await page.locator('#redaction-content-text').fill('user42@test.io');
      await use(page);
      await session.finish({ level: 'mocked local', fixture: 'ocr-moving.webm' });
    } finally {
      await page.context().tracing.stop({ path: info.outputPath('trace.zip') });
      await session.close();
      await info.attach('scope-diagnostics', { path: join(directory, 'diagnostics.json') });
    }
  },
});

export async function seek(page, time) {
  await page.locator('#redaction-position').fill(String(time));
  await page.locator('#redaction-position').press('Enter');
  await page.waitForFunction((t) => {
    const video = document.getElementById('redaction-source');
    return !video.seeking && Math.abs(video.currentTime - t) < 0.01;
  }, time);
}
