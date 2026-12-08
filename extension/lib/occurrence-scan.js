import { withVideo } from './content-track.js';
import { normalizeText } from './text-matching.js';
import { occurrencePlan } from './occurrence-plan.js';
import { recoverOccurrences } from './occurrence-recovery.js';
import { createFrameRecognition } from './occurrence-frame.js';

// Continue across absent frames and include duplicates. Errors cancel all workers.
export async function scanTextOccurrences({
  blob,
  target,
  duration,
  signal,
  onProgress = () => {},
}) {
  if (!normalizeText(target) || normalizeText(target).length > 256)
    throw new Error('Enter the exact text to find.');
  if (!Number.isFinite(duration) || duration <= 0 || duration > 600)
    throw new Error('Full-clip text search supports clips up to ten minutes.');
  const interval = 0.5,
    count = Math.ceil(duration / interval);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const samples = new Array(count);
  const recognizedFrames = new Map();
  let done = 0,
    width,
    height;
  const jobs = Array.from({ length: Math.min(4, count) }, (_, worker) =>
    withVideo(blob, controller.signal, async (video, seek, ocr) => {
      width = video.videoWidth;
      height = video.videoHeight;
      const recognize = createFrameRecognition(width, height, target, recognizedFrames);
      for (let i = worker; i < count; i += Math.min(4, count)) {
        controller.signal.throwIfAborted();
        const time = i * interval;
        await seek(time);
        samples[i] = { time, matches: await recognize(video, ocr) };
        done++;
        await onProgress({
          progress: done / count,
          done,
          count,
          time,
          occurrences: samples.reduce((n, s) => n + (s?.matches.length || 0), 0),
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
    await recoverOccurrences({
      blob,
      samples,
      width,
      height,
      target,
      signal: controller.signal,
      onProgress,
    });
    const masks = occurrencePlan(samples, { duration, interval, width, height });
    return { masks, samples, interval };
  } finally {
    controller.abort();
    await Promise.allSettled(jobs);
    signal?.removeEventListener('abort', abort);
  }
}
