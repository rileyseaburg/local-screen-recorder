import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const modules = [
  'occurrence-plan',
  'text-contrast',
  'occurrence-regions',
  'occurrence-crop',
  'occurrence-frame',
  'occurrence-recovery',
  'occurrence-scan',
  'redaction',
  'redaction-validation',
  'redaction-timeline',
  'redaction-scope',
  'media-event',
  'timestamp-export',
  'export-sink',
  'export-compositor',
].map((name) => `extension/lib/${name}.js`);

test('static/local: refactored modules respect the 80-code-line budget', async () => {
  const helpers = (await readdir('scripts/lib')).filter((name) => name.endsWith('.js'));
  const files = [
    ...modules,
    'scripts/prove-extension-ui.js',
    'extension/scope-controls.js',
    'scripts/diagnose-export-timing.js',
    ...helpers.map((name) => `scripts/lib/${name}`),
  ];
  for (const file of files) {
    // Count formatted, nonempty lines except line comments. Block comments still
    // count conservatively; the separate formatting check enforces layout.
    const code = (await readFile(file, 'utf8'))
      .split(/\r?\n/)
      .filter((line) => line.trim() && !line.trim().startsWith('//'));
    assert.ok(code.length <= 80, `${file}: ${code.length} code lines (limit 80)`);
  }
});
