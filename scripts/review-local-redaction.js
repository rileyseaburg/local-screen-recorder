// Local review artifacts only; approval is a separate explicit invocation after inspection.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const directory = resolve(process.argv[2]);
const action = process.argv[3] || 'sheets';
if (action === 'sheets') {
  const frames = (await readdir(join(directory, 'previews')))
    .filter((name) => /^frame-[\d.]+\.jpg$/.test(name))
    .sort();
  if (!frames.length) throw new Error('No preview frames to review.');
  const list = frames
    .map((name) => {
      const path = join(directory, 'previews', name).replaceAll('\\', '/');
      return `file '${path.replaceAll("'", "'\\''")}'`;
    })
    .join('\n');
  const input = join(directory, 'preview-list.txt');
  await writeFile(input, list + '\n');
  const result = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-n',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      input,
      '-vf',
      'scale=746:540,tile=4x4:padding=2:margin=2',
      '-fps_mode',
      'vfr',
      '-q:v',
      '3',
      join(directory, 'review-%02d.jpg'),
    ],
    { stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Contact-sheet generation exited ${result.status}.`);
  console.log(`Created local review sheets from ${frames.length} preview frames.`);
} else if (action === 'approve') {
  const plan = JSON.parse(await readFile(join(directory, 'candidate-plan.json'), 'utf8'));
  const sheets = (await readdir(directory)).filter((name) => /^review-\d+\.jpg$/.test(name));
  if (!sheets.length) throw new Error('Create and inspect local review sheets before approval.');
  plan.reviewed = true;
  plan.review = {
    at: new Date().toISOString(),
    method: 'agent inspected local preview sheets',
    sheets,
  };
  await writeFile(join(directory, 'reviewed-plan.json'), JSON.stringify(plan, null, 2), {
    flag: 'wx',
  });
  console.log('Saved source-bound reviewed plan. Original recording is unchanged.');
} else {
  throw new Error('Action must be sheets or approve.');
}
