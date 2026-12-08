// Opt-in real-file UI run. No fixtures, seeded masks, direct OCR/export calls,
// personal profile or uploads. Review gates require prior artifact inspection.
import { expect } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { openProofSession } from './lib/proof-session.js';
import { proveBaseline } from './lib/proof-baseline.js';
import { proveOccurrences } from './lib/proof-occurrences.js';

const [inputArg, target, directoryArg, mode = 'baseline'] = process.argv.slice(2);
if (!inputArg || !target || !directoryArg)
  throw new Error('INPUT TARGET OUTPUT_DIR [MODE] required');
const input = resolve(inputArg),
  directory = resolve(directoryArg);
await mkdir(directory, { recursive: true });
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sourceHash = digest(await readFile(input));
const session = await openProofSession(directory);
try {
  const { page } = session;
  const picker = page.waitForEvent('filechooser');
  await page.locator('#import-video').click();
  await (await picker).setFiles(input);
  await expect(page.locator('#import-status')).toContainText('Imported locally', {
    timeout: 60_000,
  });
  await session.record('UI import', { sourceHash });
  await page.getByRole('button', { name: 'Redact PII', exact: true }).click();
  await expect(page.locator('#redaction-dialog')).toBeVisible();
  if (mode === 'baseline') await proveBaseline(page, target, session.record);
  else if (mode === 'all') await proveOccurrences(session, target, directory);
  else throw new Error('Unknown mode');
  await session.finish({ sourceHash, mode });
} finally {
  await session.close();
  if (digest(await readFile(input)) !== sourceHash) throw new Error('Source changed');
}
