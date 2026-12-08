// Explicit live check: creates one small, publicly linked video in the configured bucket.
// No bucket policy changes, deletions, or credential output. Keeps all evidence artifacts.
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseArgs, parseEnv } from 'node:util';
import { resolve, join } from 'node:path';
import { chromium } from '@playwright/test';
import { loadConfig } from '../server/config.js';
import { createStorage } from '../server/storage.js';
import { createApp } from '../server/app.js';
import { videoContentType, videoExtension } from '../extension/lib/video-format.js';

const { values } = parseArgs({ options: { file: { type: 'string' } } });
if (!values.file)
  throw new Error('Specify --file with a non-sensitive MP4 or WebM test recording.');
const config = loadConfig(parseEnv(await readFile('.env', 'utf8')));
const source = await readFile(values.file);
const contentType = videoContentType(
  source.toString('ascii', 4, 8) === 'ftyp' ? 'video/mp4' : 'video/webm',
);
const extension = videoExtension(contentType);

if (source.length > 5 * 1024 * 1024) throw new Error('Use a test clip smaller than 5 MB.');
const id = randomUUID();
const directory = join('dist', 'live-validation', id);
await mkdir(directory, { recursive: true });
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const evidence = {
  level: 'real platform upload',
  startedAt: new Date().toISOString(),
  id,
  endpoint: config.endpoint,
  bucket: config.bucket,
  source: resolve(values.file),
  sourceBytes: source.length,
  sourceSha256: hash(source),
};
const storage = createStorage(config);
const server = createApp(config, storage).listen(0, '127.0.0.1');
let browser;
let stage = 'readiness';
try {
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    Authorization: `Bearer ${config.token}`,
    Origin: [...config.allowedOrigins][0],
  };
  const ready = await fetch(`${base}/api/config`, { headers, signal: AbortSignal.timeout(20_000) });
  evidence.readinessStatus = ready.status;
  if (ready.status !== 200) throw new Error('Storage readiness check failed.');

  stage = 'upload';
  const uploaded = await fetch(`${base}/api/recordings/${id}`, {
    method: 'POST',
    body: source,
    headers: {
      ...headers,
      'Content-Type': contentType,
      'X-Recording-Title': 'Local%20Screen%20Recorder%20synthetic%20upload%20check',
    },
    signal: AbortSignal.timeout(90_000),
  });
  evidence.uploadStatus = uploaded.status;
  if (uploaded.status !== 201) throw new Error('Gateway upload failed.');
  const result = await uploaded.json();
  evidence.objectKey = result.key;
  evidence.url = result.url;

  stage = 'cdn-download';
  const response = await fetch(result.url, {
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  evidence.cdnStatus = response.status;
  evidence.contentType = response.headers.get('content-type');
  if (response.status !== 200) throw new Error('CDN did not return the uploaded video.');
  const downloaded = Buffer.from(await response.arrayBuffer());
  await writeFile(join(directory, `cdn-video.${extension}`), downloaded);
  evidence.downloadBytes = downloaded.length;
  evidence.downloadSha256 = hash(downloaded);
  if (evidence.sourceSha256 !== evidence.downloadSha256)
    throw new Error('CDN content differs from source.');
  if (!evidence.contentType?.startsWith(contentType))
    throw new Error('CDN returned the wrong video content type.');

  stage = 'cdn-range';
  const range = await fetch(result.url, {
    headers: { Range: 'bytes=0-63' },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  evidence.rangeStatus = range.status;
  evidence.contentRange = range.headers.get('content-range');
  const ranged = Buffer.from(await range.arrayBuffer());
  if (range.status !== 206 || !ranged.equals(source.subarray(0, 64)))
    throw new Error('CDN byte-range check failed.');

  stage = 'browser-playback';
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.tracing.start({ screenshots: false, snapshots: true, sources: true });
  try {
    const page = await context.newPage();
    await page.setContent(
      '<!doctype html><title>Live CDN playback check</title><video id="video" muted controls></video>',
    );
    evidence.playback = await page.evaluate(async (url) => {
      const video = document.getElementById('video');
      video.src = url;
      video.muted = true;
      const playback = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Video playback timed out.')), 20_000);
        video.onerror = () => {
          clearTimeout(timeout);
          reject(new Error('Video decoder/network error.'));
        };
        video.ontimeupdate = () => {
          if (video.currentTime > 0.25 && video.videoWidth > 0) {
            clearTimeout(timeout);
            video.pause();
            resolve({
              currentTime: video.currentTime,
              width: video.videoWidth,
              height: video.videoHeight,
              readyState: video.readyState,
            });
          }
        };
      });
      await video.play();
      return playback;
    }, result.url);
  } finally {
    await context.tracing.stop({ path: join(directory, 'cdn-playback-trace.zip') });
  }
  evidence.result = 'passed';
  evidence.finishedAt = new Date().toISOString();
} catch (error) {
  evidence.result = 'failed';
  evidence.failedStage = stage;
  // Only a type, not arbitrary provider response text.
  evidence.errorType = error.name;
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  storage.close();
  await writeFile(join(directory, 'evidence.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ ...evidence, artifactDirectory: directory }, null, 2));
}
