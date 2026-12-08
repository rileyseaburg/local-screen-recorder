import { validateMasks } from './redaction-validation.js';
import { createExportSink } from './export-sink.js';
import { createExportCompositor } from './export-compositor.js';

// Slow encoders apply backpressure instead of dropping source time.
export async function exportTimestamped({
  blob,
  masks,
  removeAudio,
  duration,
  onChunk,
  onProgress = () => {},
  signal,
}) {
  const boxes = validateMasks(masks);
  if (!boxes.length && !removeAudio)
    throw new Error('Add a box or choose Remove audio before exporting.');
  signal?.throwIfAborted();
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined')
    throw new Error(
      'This browser cannot encode timestamped H.264 video. Use current Chrome or Edge.',
    );
  const { Input, BlobSource, ALL_FORMATS, Output, Mp4OutputFormat, StreamTarget, Conversion } =
    await import('../vendor/video/mediabunny.min.mjs');
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  let conversion, timeout, failure;
  const abort = () => {
    void conversion?.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error('This recording has no video track.');
    const compositor = createExportCompositor(video, boxes, signal);
    const sink = createExportSink(StreamTarget, onChunk, signal);
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'fragmented' }),
      target: sink.target,
    });
    conversion = await Conversion.init({
      input,
      output,
      tags: {},
      showWarnings: false,
      video: compositor.videoOptions,
      audio: removeAudio ? { discard: true } : { codec: 'aac', bitrate: 128_000 },
    });
    if (
      !conversion.isValid ||
      conversion.discardedTracks.some(({ reason }) => reason !== 'discarded_by_user')
    )
      throw new Error(
        'This browser cannot decode and encode all required tracks. No copy was published.',
      );
    conversion.onProgress = (progress) => onProgress(Math.min(0.99, progress));
    timeout = setTimeout(
      () => {
        failure = new Error('Export stalled. No copy was published.');
        abort();
      },
      Math.max(120_000, (duration * 6 + 60) * 1000),
    );
    signal?.throwIfAborted();
    await conversion.execute();
    signal?.throwIfAborted();
    if (failure) throw failure;
    if (!sink.size || !compositor.frameCount)
      throw new Error('No complete redacted video was produced.');
    onProgress(1);
    return { mimeType: 'video/mp4', size: sink.size, duration };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
    await conversion?.cancel().catch(() => {});
    input.dispose();
  }
}
