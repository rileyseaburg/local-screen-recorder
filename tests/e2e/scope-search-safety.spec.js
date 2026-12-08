import { test, expect, seek } from './scope-fixture.js';

test('mocked local: cancelling selected-email search preserves the original timed box', async ({
  editor: page,
}) => {
  const original = await page.locator('#redaction-track option').allTextContents();
  await seek(page, 0.1);
  await page.locator('#redaction-auto').click();
  await expect(page.locator('#redaction-cancel')).toBeVisible();
  await page.locator('#redaction-cancel').click();
  await expect(page.locator('#redaction-find-status')).toContainText('cancelled');
  expect(await page.locator('#redaction-track option').allTextContents()).toEqual(original);
  await expect(page.locator('#redaction-from')).toHaveValue('0.9');
  await expect(page.locator('#redaction-coverage-status')).toContainText(
    'No redaction boxes active here',
  );
  await expect(page.locator('#redaction-auto')).toBeEnabled();
});

test('mocked local: selected text with no occurrences leaves existing protection intact', async ({
  editor: page,
}) => {
  test.setTimeout(120_000);
  const original = await page.locator('#redaction-track option').allTextContents();
  await page.locator('#redaction-content-text').fill('missing-address@example.invalid');
  await page.locator('#redaction-auto').click();
  await expect(page.locator('#redaction-find-status')).toContainText('No exact text found', {
    timeout: 90_000,
  });
  expect(await page.locator('#redaction-track option').allTextContents()).toEqual(original);
  await expect(page.locator('#redaction-coverage-status')).toContainText(
    '1 of 1 boxes active here',
  );
  await expect(page.locator('#redaction-auto')).toBeEnabled();
});
