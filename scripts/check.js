import { readdir, readFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

let count = 0;
async function check(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (directory === 'extension' && entry.name === 'vendor') continue;
    if (entry.isDirectory()) await check(path);
    else if (entry.name.endsWith('.js')) {
      const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
      assert.equal(result.status, 0, `${path}: ${result.stderr}`);
      count++;
    }
  }
}
for (const directory of ['extension', 'server', 'scripts', 'tests']) await check(directory);
const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.deepEqual(manifest.permissions, [
  'storage',
  'unlimitedStorage',
  'activeTab',
  'scripting',
  'desktopCapture',
]);
assert.ok(
  !manifest.host_permissions,
  'Host access must be requested by the user, not granted at installation.',
);
for (const path of Object.values(manifest.icons)) await access(join('extension', path));
await access(join('extension', manifest.background.service_worker));
const html = await readFile('extension/recorder.html', 'utf8');
for (const path of [
  'extension/recorder.js',
  'extension/redaction-editor.js',
  'extension/scope-controls.js',
]) {
  const js = await readFile(path, 'utf8');
  for (const match of js.matchAll(/\$\('([^']+)'\)/g))
    assert.ok(html.includes(`id="${match[1]}"`), `Missing element ${match[1]}`);
}
assert.ok(!html.includes('https://'), 'Extension must not load remote assets/scripts.');
assert.ok(manifest.content_security_policy.extension_pages.includes("'wasm-unsafe-eval'"));
const ocrAssets = JSON.parse(await readFile('extension/vendor/ocr/assets.json', 'utf8'));
for (const [name, expected] of Object.entries(ocrAssets)) {
  const content = await readFile(join('extension/vendor/ocr', name));
  assert.equal(
    createHash('sha256').update(content).digest('hex'),
    expected.sha256,
    `OCR asset changed: ${name}`,
  );
}
assert.ok(ocrAssets['eng.traineddata.gz']);
assert.ok(ocrAssets['worker.min.js']);
assert.ok(ocrAssets['tesseract.esm.min.js']);
const videoAssets = JSON.parse(await readFile('extension/vendor/video/assets.json', 'utf8'));
for (const [name, expected] of Object.entries(videoAssets)) {
  const content = await readFile(join('extension/vendor/video', name));
  assert.equal(content.length, expected.bytes, `Video asset size changed: ${name}`);
  assert.equal(
    createHash('sha256').update(content).digest('hex'),
    expected.sha256,
    `Video asset changed: ${name}`,
  );
}
assert.ok(videoAssets['mediabunny.min.mjs']);
assert.ok(videoAssets.LICENSE);
console.log(
  `Static/local checks: ${count} JavaScript files parse; manifest, assets, permissions, and UI references checked.`,
);
