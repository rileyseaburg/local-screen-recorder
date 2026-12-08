import { mediaEvent } from './redaction.js';

// Check the encoded container, not the source playhead or number of draw calls.
export function assertExportDuration(actual, expected) {
  const tolerance = Math.min(1, Math.max(0.5, expected * 0.02));
  if (
    !Number.isFinite(actual) ||
    actual <= 0 ||
    !Number.isFinite(expected) ||
    expected <= 0 ||
    Math.abs(actual - expected) > tolerance
  ) {
    throw new Error(
      `Encoded video duration does not match the source (encoded ${Number(actual).toFixed(3)}s, source ${Number(expected).toFixed(3)}s). No copy was published; try exporting again.`,
    );
  }
}

export async function checkEncodedExport(blob, expectedDuration, signal) {
  const video = document.createElement('video');
  video.muted = true;
  video.className = 'export-media-source';
  document.body.append(video);
  const url = URL.createObjectURL(blob);
  try {
    const loaded = mediaEvent(video, 'loadeddata', signal);
    video.src = url;
    await loaded;
    if (!video.videoWidth || !video.videoHeight)
      throw new Error('Encoded video has no readable frames.');
    assertExportDuration(video.duration, expectedDuration);
    return video.duration;
  } finally {
    video.removeAttribute('src');
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
  }
}
