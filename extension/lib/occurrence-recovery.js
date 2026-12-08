import { recoveryRegions } from './occurrence-regions.js';
import { createCropRecovery } from './occurrence-crop.js';
export { overlaps, recoveryRegions } from './occurrence-regions.js';

export async function recoverOccurrences({
  blob,
  samples,
  width,
  height,
  target,
  signal,
  onProgress,
}) {
  const { withVideo } = await import('./content-track.js');
  // Freeze proposals: recovered matches cannot propagate through absent sections.
  const work = samples
    .map((sample, i) => ({ sample, regions: recoveryRegions(samples, i, width, height) }))
    .filter(({ regions }) => regions.length);
  const cache = new Map();
  let done = 0;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const jobs = Array.from({ length: Math.min(4, work.length) }, (_, worker) =>
    withVideo(blob, controller.signal, async (video, seek, ocr) => {
      const recover = createCropRecovery(width, height, target, cache);
      for (let i = worker; i < work.length; i += 4) {
        controller.signal.throwIfAborted();
        const { sample, regions } = work[i];
        await seek(sample.time);
        for (const region of regions) await recover(video, sample, region, ocr);
        done++;
        await onProgress?.({
          phase: 'Rechecking gaps',
          progress: done / work.length,
          done,
          count: work.length,
          time: sample.time,
          occurrences: samples.reduce((n, s) => n + s.matches.length, 0),
        });
      }
    }).catch((error) => {
      controller.abort();
      throw error;
    }),
  );
  try {
    await Promise.all(jobs);
    controller.signal.throwIfAborted();
  } finally {
    controller.abort();
    await Promise.allSettled(jobs);
    signal?.removeEventListener('abort', abort);
  }
}
