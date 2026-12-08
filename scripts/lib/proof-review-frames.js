import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Decode the actual review-player video before acknowledging its review gate.
export async function saveReviewFrames(page, directory, duration) {
  await mkdir(join(directory, 'encoded-previews'), { recursive: true });
  for (let t = 0; t < duration; t += 5) {
    await page.locator('#review-player').evaluate(
      (video, time) =>
        new Promise((resolve, reject) => {
          video.pause();
          video.onseeked = () => resolve();
          video.onerror = () => reject(new Error('Review decode failed'));
          video.currentTime = time || 0.001;
        }),
      t,
    );
    const data = await page.locator('#review-player').evaluate((video) => {
      const c = document.createElement('canvas');
      c.width = video.videoWidth;
      c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
      return c.toDataURL('image/jpeg', 0.9).split(',')[1];
    });
    await writeFile(
      join(directory, 'encoded-previews', `frame-${t.toFixed(2).padStart(7, '0')}.jpg`),
      Buffer.from(data, 'base64'),
    );
  }
}
