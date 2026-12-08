import { videoContentType } from './video-format.js';

export async function checkConnection(settings) {
  let response;
  try {
    response = await fetch(`${settings.apiUrl}/api/config`, {
      headers: { Authorization: `Bearer ${settings.token}` },
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error(
      'Cannot reach the upload server. Check its URL, HTTPS certificate, extension permission, and EXTENSION_IDS.',
    );
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Server returned ${response.status}.`);
  if (!Number.isSafeInteger(result.maxUploadBytes) || result.maxUploadBytes < 1)
    throw new Error('This is not a compatible upload server.');
  return result;
}

export function uploadRecording(settings, recording, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${settings.apiUrl}/api/recordings/${recording.id}`);
    xhr.timeout = 35 * 60 * 1000;
    xhr.setRequestHeader('Authorization', `Bearer ${settings.token}`);
    xhr.setRequestHeader('Content-Type', videoContentType(recording.mimeType));
    xhr.setRequestHeader('X-Recording-Title', encodeURIComponent(recording.title));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      let result;
      try {
        result = JSON.parse(xhr.responseText);
      } catch {
        /* Handled below. */
      }
      if (xhr.status < 200 || xhr.status >= 300)
        return reject(new Error(result?.error || `Upload failed (${xhr.status}).`));
      try {
        const url = new URL(result?.url);
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
        resolve({ ...result, url: url.href });
      } catch {
        reject(new Error('The server did not return a valid HTTPS share link.'));
      }
    };
    xhr.onerror = () =>
      reject(new Error('Upload connection lost. Your local recording is safe; try again.'));
    xhr.ontimeout = () =>
      reject(new Error('Upload timed out. Your local recording is safe; try again.'));
    xhr.onabort = () => reject(new Error('Upload cancelled. Your local recording is safe.'));
    xhr.send(blob);
  });
}
