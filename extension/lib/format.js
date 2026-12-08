import { videoExtension } from './video-format.js';

export function duration(seconds = 0) {
  const value = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  return `${hours ? `${hours}:` : ''}${String(minutes).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

export function bytes(value = 0) {
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function filename(title, mimeType) {
  return `${(title || 'Untitled recording').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 100)}.${videoExtension(mimeType)}`;
}

export function apiUrl(input) {
  const url = new URL(input);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('Use HTTPS for the upload server, or HTTP on localhost only.');
  }
  if (url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) {
    throw new Error('Enter just the server origin, for example https://capture.example.com.');
  }
  return url.origin;
}
