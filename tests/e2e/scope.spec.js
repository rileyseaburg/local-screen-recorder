import { test, expect, seek } from './scope-fixture.js';
import { writeFile } from 'node:fs/promises';

test('mocked local: earlier playhead warns without moving the later email box', async ({
  editor: page,
}, info) => {
  const original = await page.locator('#redaction-track option').allTextContents();
  await expect(page.locator('#redaction-coverage-status')).toContainText(
    '1 of 1 boxes active here',
  );
  await expect(page.locator('#redaction-jump-active')).toBeHidden();
  await seek(page, 0.1);
  await expect(page.locator('#redaction-coverage-status')).toContainText(
    'No redaction boxes active here',
  );
  await expect(page.locator('#redaction-coverage-status')).toHaveClass(/error/);
  await expect(page.locator('#redaction-coverage-status')).toBeInViewport();
  await expect(page.locator('#redaction-selected-range')).toContainText('INACTIVE here');
  await expect(page.locator('#redaction-text-scope')).toHaveValue('video');
  await expect(page.locator('#redaction-auto')).toHaveText('Redact this text throughout video');
  await page.locator('#redaction-text-scope').selectOption('forward');
  await expect(page.locator('#redaction-auto')).toHaveText('Track forward from 0.10s only');
  await page.locator('#redaction-jump-active').click();
  await expect(page.locator('#redaction-time')).toHaveText('0.90s');
  await expect(page.locator('#redaction-selected-range')).not.toContainText('INACTIVE');
  expect(await page.locator('#redaction-track option').allTextContents()).toEqual(original);
  await seek(page, 0.1);
  await page.locator('#redaction-play').click();
  await expect(page.locator('#redaction-coverage-status')).toContainText(
    '1 of 1 boxes active here',
  );
  await writeFile(
    info.outputPath('scope-proof.json'),
    JSON.stringify(
      {
        original,
        after: await page.locator('#redaction-track option').allTextContents(),
      },
      null,
      2,
    ),
  );
  await page.locator('#redaction-close').click();
  await page.getByRole('button', { name: 'Redact PII', exact: true }).click();
  await expect(page.locator('#redaction-text-scope')).toHaveValue('video');
  await expect(page.locator('#redaction-auto')).toHaveText('Redact this text throughout video');
});

test('mocked local: sticky feedback does not intercept upper-canvas placement', async ({
  editor: page,
}) => {
  for (const width of [1440, 960]) {
    await page.setViewportSize({ width, height: 1100 });
    await page.locator('#redaction-canvas').scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        page.locator('#redaction-canvas').evaluate((canvas) => {
          const rect = canvas.getBoundingClientRect();
          return (
            document.elementFromPoint(rect.x + rect.width * 0.1, rect.y + rect.height * 0.1) ===
            canvas
          );
        }),
      )
      .toBe(true);
  }
});
