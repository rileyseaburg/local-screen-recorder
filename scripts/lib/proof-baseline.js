import { expect } from '@playwright/test';

export async function proveBaseline(page, target, record) {
  await page.locator('#redaction-text-scope').selectOption('forward');
  await page.locator('#redaction-canvas').scrollIntoViewIfNeeded();
  const bounds = await page.locator('#redaction-canvas').boundingBox();
  await page.mouse.move(
    bounds.x + (bounds.width * 390) / 1492,
    bounds.y + (bounds.height * 535) / 1080,
  );
  await page.mouse.down();
  await page.mouse.move(
    bounds.x + (bounds.width * 515) / 1492,
    bounds.y + (bounds.height * 575) / 1080,
    { steps: 8 },
  );
  await page.mouse.up();
  await page.locator('#redaction-content-text').fill(target);
  await page.locator('#redaction-auto').click();
  await expect(page.locator('#redaction-cancel')).toBeHidden({ timeout: 120_000 });
  await record('UI Track this text, whole clip', {
    status: await page.locator('#redaction-tracking-feedback').innerText(),
  });
  await page.locator('#redaction-until').fill('10');
  await page.locator('#redaction-until').press('Tab');
  await page.locator('#redaction-auto').click();
  await expect(page.locator('#redaction-cancel')).toBeHidden({ timeout: 240_000 });
  await record('UI Track this text, first 10 seconds', {
    status: await page.locator('#redaction-tracking-feedback').innerText(),
    positions: await page.locator('#redaction-keyframes button').count(),
    exportDisabled: await page.locator('#redaction-export').isDisabled(),
  });
}
