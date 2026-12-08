import { mediaEvent, validateMasks } from './redaction.js';

// Work on decoded original frames, not the preview canvas (which has masks and
// numbered guides). Matching occurs in a local worker; results are keyframes.
export async function trackPixels({ blob, box, start, end, signal, onProgress = () => {} }) {
  validateMasks([box]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start)
    throw new Error('Choose a start before the end of the selected segment.');
  const interval = 0.1;
  const count = Math.ceil((end - start) / interval);
  if (count > 4000)
    throw new Error('Track a shorter segment (at most 6 minutes 40 seconds per pass).');
  signal?.throwIfAborted();
  const video = document.createElement('video');
  video.className = 'export-media-source';
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  document.body.append(video);
  const url = URL.createObjectURL(blob);
  const worker = new Worker(new URL('./tracking-worker.js', import.meta.url), { type: 'module' });
  let nextId = 0;
  const request = (message) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const cleanup = () => {
        clearTimeout(timer);
        worker.removeEventListener('message', receive);
        worker.removeEventListener('error', failed);
        signal?.removeEventListener('abort', aborted);
      };
      const receive = ({ data }) => {
        if (data.id !== id) return;
        cleanup();
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      };
      const failed = () => {
        cleanup();
        reject(new Error('Local pixel tracker could not run.'));
      };
      const aborted = () => {
        cleanup();
        reject(new DOMException('Tracking cancelled.', 'AbortError'));
      };
      const timer = setTimeout(failed, 15_000);
      worker.addEventListener('message', receive);
      worker.addEventListener('error', failed);
      signal?.addEventListener('abort', aborted, { once: true });
      if (signal?.aborted) {
        aborted();
        return;
      }
      worker.postMessage({ id, ...message }, [message.pixels]);
    });
  try {
    const loaded = mediaEvent(video, 'loadeddata', signal);
    video.src = url;
    await loaded;
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const decode = async (time) => {
      signal?.throwIfAborted();
      if (Math.abs(video.currentTime - time) > 0.00001) {
        const sought = mediaEvent(video, 'seeked', signal);
        video.currentTime = time;
        await sought;
      }
      if (video.readyState < 2) throw new Error('The selected frame could not be decoded.');
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      return context.getImageData(0, 0, canvas.width, canvas.height).data.buffer;
    };
    const templateX = Math.floor(box.x * canvas.width),
      templateY = Math.floor(box.y * canvas.height);
    await request({
      type: 'init',
      width: canvas.width,
      height: canvas.height,
      box,
      pixels: await decode(start),
    });
    const keyframes = [{ time: start, ...box }];
    let minimumScore = 1;
    for (let i = 1; i <= count; i++) {
      const time = Math.min(end, start + i * interval);
      const result = await request({ type: 'match', pixels: await decode(time) });
      if (!result.accepted)
        return {
          status: 'lost',
          lostAt: time,
          reason: result.reason,
          keyframes,
          minimumScore: Math.min(minimumScore, result.score),
        };
      minimumScore = Math.min(minimumScore, result.score);
      keyframes.push({
        time,
        x: Math.max(0, Math.min(1 - box.width, box.x + (result.x - templateX) / canvas.width)),
        y: Math.max(0, Math.min(1 - box.height, box.y + (result.y - templateY) / canvas.height)),
        width: box.width,
        height: box.height,
      });
      onProgress(i / count);
    }
    return { status: 'complete', keyframes, minimumScore };
  } finally {
    worker.terminate();
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
  }
}
