// Bundle the exact installed version for fully offline extension use.
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const directory = 'extension/vendor/video';
await mkdir(directory, { recursive: true });
const files = {
  'mediabunny.min.mjs': 'mediabunny/dist/bundles/mediabunny.min.mjs',
  LICENSE: 'mediabunny/LICENSE',
};
const manifest = {};
for (const [name, source] of Object.entries(files)) {
  await copyFile(`node_modules/${source}`, `${directory}/${name}`);
  const bytes = await readFile(`${directory}/${name}`);
  manifest[name] = {
    source,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
await writeFile(`${directory}/assets.json`, JSON.stringify(manifest, null, 2) + '\n');
console.log('Prepared local timestamp-based video encoder/muxer assets. No runtime downloads.');
