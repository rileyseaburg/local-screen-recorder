import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { createStorage } from '../server/storage.js';

async function fakeS3(t, failParts = false) {
  const requests = [];
  const http = createServer(async (req, res) => {
    const data = [];
    for await (const chunk of req) data.push(chunk);
    const url = new URL(req.url, 'http://localhost');
    const entry = { method: req.method, url, body: Buffer.concat(data), headers: req.headers };
    requests.push(entry);
    res.setHeader('Content-Type', 'application/xml');
    if (req.method === 'HEAD') return res.end();
    if (req.method === 'POST' && url.searchParams.has('uploads'))
      return res.end(
        '<InitiateMultipartUploadResult><Bucket>recordings</Bucket><Key>videos/test.webm</Key><UploadId>mock-upload</UploadId></InitiateMultipartUploadResult>',
      );
    if (req.method === 'PUT') {
      if (failParts && url.searchParams.has('partNumber')) {
        res.statusCode = 403;
        return res.end('<Error><Code>AccessDenied</Code><Message>Mock denial</Message></Error>');
      }
      res.setHeader('ETag', '"mock-etag"');
      return res.end();
    }
    if (req.method === 'POST')
      return res.end(
        '<CompleteMultipartUploadResult><Location>mock</Location><Bucket>recordings</Bucket><Key>videos/test.webm</Key><ETag>"mock-etag"</ETag></CompleteMultipartUploadResult>',
      );
    if (req.method === 'DELETE') {
      res.statusCode = 204;
      return res.end();
    }
    res.statusCode = 400;
    res.end();
  }).listen(0, '127.0.0.1');
  await once(http, 'listening');
  const storage = createStorage({
    endpoint: `http://127.0.0.1:${http.address().port}`,
    region: 'us-east-1',
    bucket: 'recordings',
    accessKeyId: 'test-access',
    secretAccessKey: 'test-secret',
  });
  t.after(() => {
    storage.close();
    http.closeAllConnections();
    return new Promise((resolve) => http.close(resolve));
  });
  return { storage, requests };
}

test('mocked local: real S3 adapter signs a small PUT with playback metadata', async (t) => {
  const { storage, requests } = await fakeS3(t);
  await storage.ready();
  const video = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2]);
  await storage.upload({
    key: 'videos/test.webm',
    body: Readable.from([video]),
    title: 'Café test',
    signal: new AbortController().signal,
  });
  const put = requests.find((request) => request.method === 'PUT');
  assert.equal(put.url.pathname, '/recordings/videos/test.webm');
  assert.deepEqual(put.body, video);
  assert.match(put.headers.authorization, /^AWS4-HMAC-SHA256 /);
  assert.equal(put.headers['content-type'], 'video/webm');
  assert.equal(put.headers['content-disposition'], 'inline');
  assert.equal(put.headers['x-amz-meta-title'], 'Caf%C3%A9%20test');
});

test('mocked local: MP4 content type reaches object storage', async (t) => {
  const { storage, requests } = await fakeS3(t);
  await storage.upload({
    key: 'videos/test.mp4',
    body: Readable.from([Buffer.from('synthetic')]),
    title: 'MP4',
    contentType: 'video/mp4',
    signal: new AbortController().signal,
  });
  const put = requests.find((request) => request.method === 'PUT');
  assert.equal(put.url.pathname, '/recordings/videos/test.mp4');
  assert.equal(put.headers['content-type'], 'video/mp4');
});
test('mocked local: real S3 adapter splits and completes multipart upload', async (t) => {
  const { storage, requests } = await fakeS3(t);
  const bytes = Buffer.alloc(8 * 1024 * 1024 + 17, 42);
  await storage.upload({
    key: 'videos/test.webm',
    body: Readable.from([bytes]),
    title: 'Multipart',
    signal: new AbortController().signal,
  });
  const parts = requests
    .filter((request) => request.method === 'PUT')
    .sort(
      (a, b) =>
        Number(a.url.searchParams.get('partNumber')) - Number(b.url.searchParams.get('partNumber')),
    );
  assert.equal(parts.length, 2);
  assert.deepEqual(Buffer.concat(parts.map((request) => request.body)), bytes);
  assert.ok(
    requests.some(
      (request) => request.method === 'POST' && request.url.searchParams.has('uploadId'),
    ),
  );
});

test('mocked local: failed multipart upload is aborted', async (t) => {
  const { storage, requests } = await fakeS3(t, true);
  await assert.rejects(
    storage.upload({
      key: 'videos/test.webm',
      body: Readable.from([Buffer.alloc(8 * 1024 * 1024 + 17)]),
      title: 'Fail',
      signal: new AbortController().signal,
    }),
    /Mock denial/,
  );
  assert.ok(
    requests.some(
      (request) =>
        request.method === 'DELETE' && request.url.searchParams.get('uploadId') === 'mock-upload',
    ),
  );
});
