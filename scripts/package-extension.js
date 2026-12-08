import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { zipSync } from 'fflate';
import './generate-icons.js';
import './prepare-ocr.js';
import './prepare-video.js';

const files = {};
async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await collect(path);
    else
      files[relative('extension', path).replaceAll('\\', '/')] = new Uint8Array(
        await readFile(path),
      );
  }
}
await collect('extension');
files.LICENSE = new Uint8Array(await readFile('LICENSE'));
await mkdir('dist', { recursive: true });
await writeFile('dist/local-screen-recorder.zip', zipSync(files));
console.log(
  `Packaged ${Object.keys(files).length} extension files: dist/local-screen-recorder.zip (no server credentials).`,
);
