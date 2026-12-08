import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const directory = 'extension/vendor/ocr';
await mkdir(directory, { recursive: true });
const files = [
  ['tesseract.js/dist/tesseract.esm.min.js', 'tesseract.esm.min.js'],
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js/dist/tesseract.min.js.LICENSE.txt', 'client-LICENSE.txt'],
  ['tesseract.js/dist/worker.min.js.LICENSE.txt', 'worker-LICENSE.txt'],
  ['tesseract.js/LICENSE.md', 'tesseract-LICENSE.md'],
  ['tesseract.js-core/LICENSE', 'core-LICENSE'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'eng.traineddata.gz'],
  ['@tesseract.js-data/eng/package.json', 'language-package.json'],
  ...['lstm', 'simd-lstm', 'relaxedsimd-lstm'].map((type) => [
    `tesseract.js-core/tesseract-core-${type}.wasm.js`,
    `tesseract-core-${type}.wasm.js`,
  ]),
];
const manifest = {};
for (const [source, destination] of files) {
  const from = `node_modules/${source}`;
  await copyFile(from, `${directory}/${destination}`);
  const content = await readFile(from);
  manifest[destination] = {
    source,
    bytes: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  };
}
await writeFile(`${directory}/assets.json`, JSON.stringify(manifest, null, 2) + '\n');
console.log(
  `Prepared ${files.length} local OCR assets and a checksum manifest. No runtime CDN downloads.`,
);
