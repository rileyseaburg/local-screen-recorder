import { mediaEvent, validateMasks } from './redaction.js';
import { createLocalOcr } from './local-ocr.js';
import { recognizeTextAtScales, trackRecognizedText } from './text-matching.js';

export async function withVideo(blob, signal, work) {
  signal?.throwIfAborted();
  const video = document.createElement('video');
  video.className = 'export-media-source';
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  document.body.append(video);
  const url = URL.createObjectURL(blob);
  let ocr;
  try {
    const loaded = mediaEvent(video, 'loadeddata', signal);
    video.src = url;
    await loaded;
    if (!video.videoWidth || !video.videoHeight)
      throw new Error('This recording has no readable video frames.');
    const seek = async (time) => {
      signal?.throwIfAborted();
      // Explicitly seek even the initial time: loadeddata alone can precede
      // availability of that first frame to drawImage in Chromium.
      const sought = mediaEvent(video, 'seeked', signal);
      video.currentTime = time;
      await sought;
      if (video.readyState < 2) throw new Error('The selected frame could not be decoded.');
    };
    ocr = await createLocalOcr(signal);
    return await work(video, seek, ocr);
  } finally {
    await ocr?.close();
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
  }
}

export function readSelectedText({ blob, box, time, signal }) {
  validateMasks([box]);
  return withVideo(blob, signal, async (video, seek, ocr) => {
    await seek(time);
    const left = Math.floor(box.x * video.videoWidth),
      top = Math.floor(box.y * video.videoHeight);
    const width = Math.max(1, Math.ceil(box.width * video.videoWidth));
    const height = Math.max(1, Math.ceil(box.height * video.videoHeight));
    const scale = Math.min(3, 3200 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    canvas
      .getContext('2d', { alpha: false })
      .drawImage(video, left, top, width, height, 0, 0, canvas.width, canvas.height);
    const data = await ocr.recognize(canvas, '6');
    const text = (data.text || '').trim().replace(/\s+/g, ' ');
    if (!text || text.length > 256)
      throw new Error(
        'Could not read a short, clear text selection. Draw a tighter box or type the exact text.',
      );
    return text;
  });
}

export function trackTextContent({ blob, target, start, end, signal, onProgress }) {
  return withVideo(blob, signal, async (video, seek, ocr) => {
    const maximum = 3200 / Math.max(video.videoWidth, video.videoHeight);
    const scales = [...new Set([2, 1, 3].map((scale) => Math.min(scale, maximum)))];
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    return trackRecognizedText({
      target,
      start,
      end,
      signal,
      // Let the consumer copy the decoded frame before the next seek.
      onProgress: (progress, frame) => onProgress?.(progress, frame, video),

      recognizeFrame: async (time) => {
        await seek(time);
        return recognizeTextAtScales({
          target,
          scales,
          signal,
          recognize: async (scale) => {
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            return {
              data: await ocr.recognize(canvas),
              width: canvas.width,
              height: canvas.height,
            };
          },
        });
      },
    });
  });
}
