import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createApp, videoStream } from '../server/app.js';
import { loadConfig, publicUrl } from '../server/config.js';
import { duration, bytes, filename, apiUrl } from '../extension/lib/format.js';

// Test-only credentials. No tests contact MinIO or the public CDN.
const env = {
  UPLOAD_TOKEN: 'test-only-upload-token-0123456789abcdef',
  EXTENSION_IDS: 'a'.repeat(32),
  MINIO_ACCESS_KEY: 'test-key',
  MINIO_SECRET_KEY: 'test-secret',
};
const config = loadConfig(env);
const headers = {
  Authorization: `Bearer ${env.UPLOAD_TOKEN}`,
  Origin: `chrome-extension://${env.EXTENSION_IDS}`,
  'Content-Type': 'video/webm',
};
const video = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
const logger = { error() {} };

async function server(t, overrides = {}, options = {}) {
  const objects = new Map();
  const storage = {
    async ready() {},
    async upload({ key, body, title, contentType }) {
      const chunks = [];
      for await (const chunk of body) chunks.push(chunk);
      objects.set(key, { data: Buffer.concat(chunks), title, contentType });
    },
    ...overrides,
  };
  const http = createApp({ ...config, ...options }, storage, logger).listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(
    () =>
      new Promise((resolve) => {
        http.close(resolve);
        http.closeAllConnections();
      }),
  );
  return { url: `http://127.0.0.1:${http.address().port}`, objects };
}

test('static/local: configuration is secure by default and rejects invalid values', () => {
  assert.equal(config.endpoint, 'http://192.168.50.223:9000');
  assert.equal(config.cdnBaseUrl, 'https://cdn.spotlessbinco.com/recordings');
  assert.equal(config.host, '127.0.0.1');
  for (const invalid of [
    { UPLOAD_TOKEN: 'short' },
    { EXTENSION_IDS: '*' },
    { MINIO_SECRET_KEY: '' },
    { MAX_UPLOAD_MB: '-2' },
    { MAX_CONCURRENT_UPLOADS: '0' },
    { PORT: 'nope' },
    { CDN_BASE_URL: 'javascript:alert(1)' },
    { CDN_BASE_URL: 'http://cdn.example.com' },
    { MINIO_ENDPOINT: 'http://user:password@minio/' },
    { MINIO_BUCKET: '../bad' },
  ])
    assert.throws(() => loadConfig({ ...env, ...invalid }));
  assert.equal(
    publicUrl(config, 'videos/hello world.webm'),
    'https://cdn.spotlessbinco.com/recordings/videos/hello%20world.webm',
  );
});

test('static/local: extension formatting and safe server origins', () => {
  assert.equal(duration(3661), '1:01:01');
  assert.equal(duration(65), '01:05');
  assert.equal(bytes(1024 * 1024), '1.0 MB');
  assert.equal(filename('a/b:c'), 'a-b-c.webm');
  assert.equal(apiUrl('http://localhost:8787/'), 'http://localhost:8787');
  assert.equal(apiUrl('https://capture.example.com'), 'https://capture.example.com');
  for (const input of [
    'http://192.168.50.223:8787',
    'javascript:alert(1)',
    'https://user:pass@example.com',
    'https://example.com/path',
    'https://example.com?token=secret',
  ])
    assert.throws(() => apiUrl(input));
});

test('mocked local: health is public, configuration requires auth, untrusted origins fail', async (t) => {
  const { url } = await server(t);
  assert.equal((await fetch(`${url}/healthz`)).status, 200);
  assert.equal((await fetch(`${url}/api/config`)).status, 401);
  assert.equal(
    (await fetch(`${url}/api/config`, { headers: { ...headers, Authorization: 'Bearer wrong' } }))
      .status,
    401,
  );
  assert.equal(
    (await fetch(`${url}/api/config`, { headers: { ...headers, Origin: 'https://evil.example' } }))
      .status,
    403,
  );
  const response = await fetch(`${url}/api/config`, { headers });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.maxUploadBytes, 1024 ** 3);
  assert.ok(!JSON.stringify(data).includes('test-secret'));
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('mocked local: CORS and private-network preflight allow only configured origins', async (t) => {
  const { url } = await server(t);
  const response = await fetch(`${url}/api/config`, {
    method: 'OPTIONS',
    headers: { Origin: headers.Origin, 'Access-Control-Request-Private-Network': 'true' },
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), headers.Origin);
  assert.equal(response.headers.get('access-control-allow-private-network'), 'true');
  assert.equal(
    (await fetch(`${url}/api/config`, { method: 'OPTIONS', headers: { Origin: 'null' } })).status,
    403,
  );
});

test('mocked local: streamed upload preserves bytes and stable retry URL', async (t) => {
  const { url, objects } = await server(t);
  const id = randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(`${url}/api/recordings/${id}`, {
      method: 'POST',
      headers: { ...headers, 'X-Recording-Title': encodeURIComponent('A café walkthrough') },
      body: video,
    });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.url, `${config.cdnBaseUrl}/videos/${id}.webm`);
    assert.equal(result.size, video.length);
  }
  assert.equal(objects.size, 1);
  assert.deepEqual(objects.get(`videos/${id}.webm`).data, video);
  assert.equal(objects.get(`videos/${id}.webm`).title, 'A café walkthrough');
});

test('mocked local: MP4 uploads preserve type and reject disguised formats', async (t) => {
  const { url, objects } = await server(t);
  const id = randomUUID();
  const mp4 = Buffer.from('000000186674797069736f6d0000000069736f6d6d703432', 'hex');
  const response = await fetch(`${url}/api/recordings/${id}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'video/mp4' },
    body: mp4,
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).url, `${config.cdnBaseUrl}/videos/${id}.mp4`);
  assert.deepEqual(objects.get(`videos/${id}.mp4`).data, mp4);
  assert.equal(objects.get(`videos/${id}.mp4`).contentType, 'video/mp4');
  const bad = Buffer.from('00000018667479706e6f70650000000069736f6d6d703432', 'hex');
  for (const body of [video, bad]) {
    assert.equal(
      (
        await fetch(`${url}/api/recordings/${randomUUID()}`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'video/mp4' },
          body,
        })
      ).status,
      body === video ? 400 : 415,
    );
  }
  const guard = videoStream(mp4.length, 1024, 'video/mp4');
  const chunks = [];
  guard.on('data', (chunk) => chunks.push(chunk));
  await pipeline(Readable.from([mp4.subarray(0, 7), mp4.subarray(7)]), guard);
  assert.deepEqual(Buffer.concat(chunks), mp4);
  assert.equal(objects.size, 1);
});
test('mocked local: invalid uploads are rejected without storing anything', async (t) => {
  const { url, objects } = await server(t, {}, { maxUploadBytes: 32 });
  const id = randomUUID();
  const cases = [
    { id: 'bad', expected: 400 },
    { headers: { Authorization: 'Bearer no' }, expected: 401 },
    { headers: { 'Content-Type': 'text/html' }, expected: 415 },
    { headers: { 'Content-Encoding': 'gzip' }, expected: 415 },
    { headers: { 'X-Recording-Title': '%invalid' }, expected: 400 },
    { headers: { 'X-Recording-Title': 'x'.repeat(121) }, expected: 400 },
    { body: Buffer.alloc(33), expected: 413 },
    { body: Buffer.alloc(0), expected: 400 },
    { body: Buffer.from('<html>bad'), expected: 415 },
  ];
  for (const input of cases) {
    const response = await fetch(`${url}/api/recordings/${input.id || id}`, {
      method: 'POST',
      headers: { ...headers, ...input.headers },
      body: input.body ?? video,
    });
    assert.equal(response.status, input.expected, JSON.stringify(input));
  }
  assert.equal(objects.size, 0);
});

test('mocked local: storage failures are sanitized and permit retry', async (t) => {
  const { url } = await server(t, {
    async ready() {
      throw new Error('secret');
    },
    async upload() {
      throw new Error('secret');
    },
  });
  const response = await fetch(`${url}/api/config`, { headers });
  assert.equal(response.status, 503);
  assert.ok(!(await response.text()).includes('secret'));
  const id = randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    const failed = await fetch(`${url}/api/recordings/${id}`, {
      method: 'POST',
      headers,
      body: video,
    });
    assert.equal(failed.status, 502);
    assert.ok(!(await failed.text()).includes('secret'));
  }
});

test('mocked local: concurrent uploads are bounded and duplicate IDs locked', async (t) => {
  let entered;
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  let finish;
  const gate = new Promise((resolve) => {
    finish = resolve;
  });
  const { url } = await server(
    t,
    {
      async upload({ body }) {
        for await (const chunk of body) assert.ok(chunk);
        entered();
        await gate;
      },
    },
    { maxConcurrentUploads: 1 },
  );
  const id = randomUUID();
  const first = fetch(`${url}/api/recordings/${id}`, { method: 'POST', headers, body: video });
  await started;
  try {
    assert.equal(
      (await fetch(`${url}/api/recordings/${id}`, { method: 'POST', headers, body: video })).status,
      409,
    );
    assert.equal(
      (
        await fetch(`${url}/api/recordings/${randomUUID()}`, {
          method: 'POST',
          headers,
          body: video,
        })
      ).status,
      429,
    );
  } finally {
    finish();
  }
  assert.equal((await first).status, 201);
});

test('static/local: stream guard handles split headers, truncation, and oversize', async () => {
  const consume = async (source) => {
    for await (const chunk of source) assert.ok(chunk);
  };
  await pipeline(
    Readable.from([video.subarray(0, 1), video.subarray(1, 3), video.subarray(3)]),
    videoStream(8, 32),
    consume,
  );
  await assert.rejects(pipeline(Readable.from([video]), videoStream(9, 32), consume), /incomplete/);
  await assert.rejects(pipeline(Readable.from([video]), videoStream(7, 32), consume), /limit/);
});
