import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Read normal editor controls and rendered canvas pixels; never provide masks.
export async function saveEditorPreviews(page, directory, count, record) {
  const duration = Number(await page.locator('#redaction-position').getAttribute('max'));
  const ranges = [];
  for (let i = 0; i < count; i++) {
    await page.locator('#redaction-track').selectOption(String(i));
    ranges.push({
      start: Number(await page.locator('#redaction-from').inputValue()),
      end: Number(await page.locator('#redaction-until').inputValue()),
      positions: await page.locator('#redaction-keyframes button').count(),
    });
  }
  await record('UI timed boxes', { ranges });
  await mkdir(join(directory, 'previews'), { recursive: true });
  const times = new Set();
  for (let t = 0; t < duration; t += 5) times.add(t);
  for (const range of ranges)
    for (const t of [range.start - 0.1, range.start + 0.1, range.end - 0.1, range.end + 0.1])
      if (t >= 0 && Number(t.toFixed(2)) <= duration - 0.02) times.add(Number(t.toFixed(2)));
  for (const time of [...times].sort((a, b) => a - b)) {
    await page.locator('#redaction-position').fill(String(time));
    await page.locator('#redaction-position').press('Enter');
    await page.waitForFunction((t) => {
      const v = document.getElementById('redaction-source');
      return !v.seeking && Math.abs(v.currentTime - t) < 0.01;
    }, time);
    await page.waitForTimeout(120);
    const data = await page
      .locator('#redaction-canvas')
      .evaluate((canvas) => canvas.toDataURL('image/jpeg', 0.9).split(',')[1]);
    await writeFile(
      join(directory, 'previews', `frame-${time.toFixed(2).padStart(7, '0')}.jpg`),
      Buffer.from(data, 'base64'),
    );
  }
  await record('UI preview frames saved', { count: times.size });
  return duration;
}
