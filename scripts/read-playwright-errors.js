// Read-only diagnostic for preserved Playwright trace errors.
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
const [path] = process.argv.slice(2);
if (!path) throw new Error('Usage: node scripts/read-playwright-errors.js TRACE_ZIP');
for (const [name, bytes] of Object.entries(unzipSync(await readFile(path)))) {
  if (!name.endsWith('.trace')) continue;
  for (const line of strFromU8(bytes).split('\n')) {
    if (!line) continue;
    const event = JSON.parse(line);
    if (event.method === 'pageError' || event.method === 'pageerror' || event.error)
      console.log(JSON.stringify(event));
  }
}
