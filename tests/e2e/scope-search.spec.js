import { test, expect, seek } from './scope-fixture.js';
import { writeFile } from 'node:fs/promises';
import { verifyDefaultExport } from './default-export-proof.js';

test('mocked local: selected email whole-video search replaces its limited box and requires review', async ({
  editor: page,
}, info) => {
  test.setTimeout(240_000);
  const original = await page.locator('#redaction-track option').allTextContents();
  await expect(page.locator('#redaction-text-scope')).toHaveValue('video');
  await page.locator('#redaction-auto').click();
  await expect(page.locator('#redaction-find-text')).toHaveValue('user42@test.io');
  await expect(page.locator('#redaction-find-status')).toContainText('Search finished', {
    timeout: 90_000,
  });
  const results = await page.locator('#redaction-track option').allTextContents();
  expect(results.length).toBeGreaterThan(0);
  expect(results).not.toContain(original[0]);
  await seek(page, 0.1);
  await page.locator('#redaction-track').selectOption('0');
  await expect(page.locator('#redaction-from')).toHaveValue('0');
  await expect(page.locator('#redaction-coverage-status')).not.toContainText(
    'No redaction boxes active here',
  );
  await expect(page.locator('#redaction-export')).toBeDisabled();
  for (let i = 0; i < results.length; i++) {
    await page.locator('#redaction-track').selectOption(String(i));
    await page.locator('#redaction-auto-review').click();
  }
  await expect(page.locator('#redaction-export')).toBeEnabled();
  await writeFile(
    info.outputPath('whole-video-scope.json'),
    JSON.stringify({ original, results }, null, 2),
  );
  await verifyDefaultExport(page, info);
});
