import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Transform } from 'node:stream';
import { publicUrl } from './config.js';

const digest = (value) => createHash('sha256').update(value).digest();
const problem = (message, status) => Object.assign(new Error(message), { status });

export function videoStream(expectedBytes, maxBytes, contentType = 'video/webm') {
  let size = 0;
  let prefix = Buffer.alloc(0);
  let inspected = false;
  return new Transform({
    transform(chunk, encoding, done) {
      size += chunk.length;
      if (size > maxBytes || size > expectedBytes)
        return done(problem('Recording exceeds the upload size limit.', 413));
      if (!inspected) {
        prefix = Buffer.concat([prefix, chunk]);
        if (contentType === 'video/mp4') {
          if (prefix.length < 16) return done();
          const boxSize = prefix.readUInt32BE(0);
          if (
            boxSize < 16 ||
            boxSize > expectedBytes ||
            prefix.toString('ascii', 4, 8) !== 'ftyp' ||
            !/^(isom|iso[2-9]|mp4[12]|avc1|dash|cmfc)$/.test(prefix.toString('ascii', 8, 12))
          )
            return done(problem('Expected an MP4 recording.', 415));
        } else {
          if (prefix.length < 4) return done();
          if (!prefix.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])))
            return done(problem('Expected a WebM recording.', 415));
        }
        inspected = true;
        this.push(prefix);
        prefix = null;
      } else this.push(chunk);
      done();
    },
    flush(done) {
      if (!inspected || size !== expectedBytes)
        return done(problem('Recording was empty or incomplete.', 400));
      done();
    },
  });
}

export function createApp(config, storage, logger = console) {
  const app = express();
  const tokenHash = digest(`Bearer ${config.token}`);
  const active = new Set();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    });
    const origin = req.get('Origin');
    if (origin && !config.allowedOrigins.has(origin))
      return res
        .status(403)
        .json({ error: 'This extension origin is not allowed. Check EXTENSION_IDS.' });
    if (origin) {
      res.set('Access-Control-Allow-Origin', origin);
      res.vary('Origin');
      res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Recording-Title');
      if (req.get('Access-Control-Request-Private-Network') === 'true')
        res.set('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  app.get('/healthz', (req, res) => res.json({ status: 'ok' }));
  app.use('/api', (req, res, next) => {
    if (!timingSafeEqual(tokenHash, digest(req.get('Authorization') || '')))
      return res.status(401).json({ error: 'Invalid upload token.' });
    next();
  });

  app.get('/api/config', async (req, res) => {
    try {
      await storage.ready();
      res.json({ maxUploadBytes: config.maxUploadBytes, cdnBaseUrl: config.cdnBaseUrl });
    } catch (error) {
      logger.error('Storage readiness failed:', error.name);
      res.status(503).json({
        error:
          'MinIO bucket is not accessible. Check server credentials, network, and bucket setup.',
      });
    }
  });

  app.post('/api/recordings/:id', async (req, res) => {
    const { id } = req.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))
      return res.status(400).json({ error: 'A valid recording UUID is required.' });
    const contentType = req.get('Content-Type')?.split(';')[0].trim().toLowerCase();
    if (!['video/webm', 'video/mp4'].includes(contentType))
      return res.status(415).json({ error: 'Only MP4 or WebM recordings are supported.' });
    if (req.get('Content-Encoding'))
      return res.status(415).json({ error: 'Compressed request bodies are not supported.' });
    const lengthHeader = req.get('Content-Length');
    if (!lengthHeader || !/^\d+$/.test(lengthHeader))
      return res.status(411).json({ error: 'Content-Length is required.' });
    const length = Number(lengthHeader);
    if (!Number.isSafeInteger(length) || length > config.maxUploadBytes)
      return res.status(413).json({ error: 'Recording exceeds the upload size limit.' });
    if (length < 4) return res.status(400).json({ error: 'Recording is empty or incomplete.' });
    let title;
    try {
      title = decodeURIComponent(req.get('X-Recording-Title') || 'Untitled recording').trim();
    } catch {
      return res.status(400).json({ error: 'Recording title is not valid URI-encoded text.' });
    }
    if (title.length > 120 || /[\u0000-\u001f\u007f]/.test(title))
      return res.status(400).json({
        error: 'Recording title must be at most 120 characters with no control characters.',
      });
    if (active.has(id))
      return res.status(409).json({ error: 'This recording is already uploading.' });
    if (active.size >= config.maxConcurrentUploads)
      return res
        .status(429)
        .set('Retry-After', '10')
        .json({ error: 'The upload server is busy. Try again shortly.' });

    active.add(id);
    const key = `videos/${id}.${contentType === 'video/mp4' ? 'mp4' : 'webm'}`;
    const controller = new AbortController();
    const body = videoStream(length, config.maxUploadBytes, contentType);
    let streamError;
    body.on('error', (error) => {
      streamError = error;
      controller.abort();
    });
    const abort = () => {
      controller.abort();
      body.destroy(problem('Upload interrupted.', 400));
    };
    const onClose = () => {
      if (!res.writableEnded) abort();
    };
    req.once('aborted', abort);
    res.once('close', onClose);
    const timeout = setTimeout(abort, config.uploadTimeoutMs);
    timeout.unref();
    try {
      const uploaded = storage.upload({
        key,
        body,
        title: title || 'Untitled recording',
        contentType,
        signal: controller.signal,
      });
      req.pipe(body);
      await uploaded;
      if (streamError) throw streamError;
      if (controller.signal.aborted) throw problem('Upload interrupted.', 400);
      res.status(201).json({ id, key, url: publicUrl(config, key), size: length });
    } catch (error) {
      const failure = streamError || error;
      logger.error('Recording upload failed:', failure.name);
      if (!res.headersSent && !res.destroyed)
        res.status(failure.status || 502).json({
          error: failure.status
            ? failure.message
            : 'MinIO upload failed. Your local recording is safe; try again.',
        });
    } finally {
      clearTimeout(timeout);
      req.off('aborted', abort);
      res.off('close', onClose);
      req.unpipe(body);
      body.destroy();
      req.resume();
      active.delete(id);
    }
  });

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((error, req, res, next) => {
    logger.error('Request failed:', error.name);
    if (!res.headersSent) res.status(500).json({ error: 'Request failed.' });
    else next(error);
  });
  return app;
}
