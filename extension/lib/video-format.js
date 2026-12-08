// H.264 + AAC in MP4 for broad player compatibility. Never disguise WebM
// bytes with an .mp4 suffix or silently discard an unsupported audio track.
export function recordingMimeType(hasAudio, recorder = globalThis.MediaRecorder) {
  const suffix = hasAudio ? ',mp4a.40.2' : '';
  const mimeType = [
    `video/mp4;codecs=avc1.420028${suffix}`,
    `video/mp4;codecs=avc1.42E01E${suffix}`,
  ].find((type) => recorder?.isTypeSupported(type));
  if (!mimeType)
    throw new Error(
      'MP4 recording (H.264/AAC) is unavailable. Update Chrome or Edge on this device. No WebM substitute was created.',
    );
  return mimeType;
}

export function videoContentType(mimeType = 'video/webm') {
  const type = mimeType.split(';')[0].trim().toLowerCase();
  if (!['video/mp4', 'video/webm'].includes(type)) throw new Error('Unsupported recording format.');
  return type;
}

export function videoExtension(mimeType) {
  return videoContentType(mimeType) === 'video/mp4' ? 'mp4' : 'webm';
}
