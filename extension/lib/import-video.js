import { mediaEvent } from './redaction.js';
import { saveRecording, saveChunk, deleteRecording } from './db.js';

// Import only a local file. Detect the container; never trust its filename/MIME.
export async function importVideo(file) {
  if (!file?.size || file.size > 1024 ** 3)
    throw new Error('Choose a nonempty MP4 or WebM smaller than 1 GB.');
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const mimeType =
    String.fromCharCode(...header.slice(4, 8)) === 'ftyp'
      ? 'video/mp4'
      : header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3
        ? 'video/webm'
        : null;
  if (!mimeType) throw new Error('Choose an MP4 or WebM video, not a renamed file.');
  const video = document.createElement('video');
  video.muted = true;
  video.className = 'export-media-source';
  document.body.append(video);
  const url = URL.createObjectURL(file);
  const id = crypto.randomUUID();
  try {
    const loaded = mediaEvent(video, 'loadeddata');
    video.src = url;
    await loaded;
    if (!Number.isFinite(video.duration)) {
      const sought = mediaEvent(video, 'seeked');
      video.currentTime = 1e10;
      await sought;
    }
    const duration = Number.isFinite(video.duration) ? video.duration : video.currentTime;
    if (!video.videoWidth || !Number.isFinite(duration) || duration <= 0 || duration >= 1e10)
      throw new Error('Cannot read this video’s frames or duration.');
    const recording = {
      id,
      title: file.name.replace(/\.(mp4|webm)$/i, '').slice(0, 120) || 'Imported video',
      createdAt: Date.now(),
      duration,
      size: file.size,
      mimeType,
      state: 'processing',
    };
    await saveRecording(recording);
    const chunkSize = 8 * 1024 ** 2;
    for (let offset = 0; offset < file.size; offset += chunkSize)
      await saveChunk(id, offset / chunkSize, file.slice(offset, offset + chunkSize, mimeType));
    recording.state = 'ready';
    await saveRecording(recording);
    return recording;
  } catch (error) {
    await deleteRecording(id).catch(() => {});
    throw error;
  } finally {
    video.removeAttribute('src');
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
  }
}
