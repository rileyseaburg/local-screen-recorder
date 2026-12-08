import { drawMaskedFrame } from './redaction.js';

// Source sample timestamps, not wall-clock playback, drive every redaction frame.
export function createExportCompositor(video, boxes, signal) {
  const canvas = document.createElement('canvas');
  canvas.width = video.displayWidth;
  canvas.height = video.displayHeight;
  const ctx = canvas.getContext('2d', { alpha: false });
  const frame = document.createElement('canvas');
  frame.width = canvas.width;
  frame.height = canvas.height;
  const frameCtx = frame.getContext('2d', { alpha: false });
  let frames = 0;
  const videoOptions = (track, n) =>
    n !== 1
      ? { discard: true }
      : {
          codec: 'avc',
          bitrate: 4_000_000,
          forceTranscode: true,
          frameRate: 30,
          keyFrameInterval: 1,
          process(sample) {
            signal?.throwIfAborted();
            sample.draw(frameCtx, 0, 0, frame.width, frame.height);
            drawMaskedFrame(ctx, frame, boxes, sample.timestamp);
            frames++;
            return canvas;
          },
        };
  return {
    videoOptions,
    get frameCount() {
      return frames;
    },
  };
}
