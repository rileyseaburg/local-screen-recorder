import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { parseEnv } from 'node:util';
import { readVaultSecret } from '../server/vault.js';
import {
  createServerEnvironment,
  serializeServerEnvironment,
  writeServerEnvironment,
} from '../server/vault-config.js';

const token = 'test-only-vault-token';
const request = { address: 'https://vault.example.test', token };
const fixture = {
  MINIO_ACCESS_KEY_ID: 'test-access',
  MINIO_SECRET_ACCESS_KEY: 'test-secret',
  MINIO_ENDPOINT: 'http://127.0.0.1:9000',
  MINIO_REGION: 'us-east-1',
  MINIO_ASSET_BUCKET: 'cdn.example.test',
  MINIO_ASSET_PUBLIC_BASE_URL: 'https://cdn.example.test',
};

test('mocked local: Vault read uses the exact KV v2 path, token header, and refuses redirects', async () => {
  const result = await readVaultSecret({
    ...request,
    fetchImpl: async (url, options) => {
      assert.equal(url.href, 'https://vault.example.test/v1/kv/data/spotlessbinco-api/minio');
      assert.equal(options.headers['X-Vault-Token'], token);
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      return Response.json({ data: { data: fixture, metadata: { version: 2 } } });
    },
  });
  assert.equal(result.version, 2);
  assert.deepEqual(result.data, fixture);
});

test('static/local: unsafe Vault addresses and paths rejected before credential transmission', async () => {
  for (const overrides of [
    { address: 'http://vault.example.test' },
    { address: 'https://user:pass@vault.example.test' },
    { address: 'https://vault.example.test/?token=secret' },
    { address: 'https://vault.example.test/path' },
    { token: '' },
    { token: 'invalid\ntoken' },
    { secretPath: '../other' },
    { secretPath: 'a//b' },
    { namespace: 'x\r\ny' },
  ]) {
    let called = false;
    await assert.rejects(
      readVaultSecret({
        ...request,
        ...overrides,
        fetchImpl: async () => {
          called = true;
        },
      }),
    );
    assert.equal(called, false);
  }
});

test('mocked local: Vault errors do not disclose secret response bodies or network messages', async () => {
  await assert.rejects(
    readVaultSecret({
      ...request,
      fetchImpl: async () => new Response('sensitive-response', { status: 403 }),
    }),
    (error) => {
      assert.match(error.message, /HTTP 403/);
      assert.ok(!error.message.includes('sensitive-response'));
      return true;
    },
  );
  await assert.rejects(
    readVaultSecret({
      ...request,
      fetchImpl: async () => {
        throw Object.assign(new Error('sensitive-network-message'), {
          cause: { code: 'ECONNREFUSED' },
        });
      },
    }),
    (error) => {
      assert.match(error.message, /ECONNREFUSED/);
      assert.ok(!error.message.includes('sensitive-network-message'));
      return true;
    },
  );
  await assert.rejects(
    readVaultSecret({
      ...request,
      fetchImpl: async () => Response.json({ data: { notKv2: true } }),
    }),
    /KV v2/,
  );
});

test('static/local: Vault field mapping includes the bucket in CDN URLs without duplication', () => {
  const { env, summary } = createServerEnvironment(fixture, 'a'.repeat(32));
  assert.equal(env.MINIO_ACCESS_KEY, fixture.MINIO_ACCESS_KEY_ID);
  assert.equal(env.MINIO_SECRET_KEY, fixture.MINIO_SECRET_ACCESS_KEY);
  assert.equal(env.MINIO_BUCKET, fixture.MINIO_ASSET_BUCKET);
  assert.equal(env.CDN_BASE_URL, 'https://cdn.example.test/cdn.example.test');
  assert.equal(env.UPLOAD_TOKEN.length, 64);
  assert.equal(env.VAULT_TOKEN, undefined);
  assert.ok(!JSON.stringify(summary).includes('test-secret'));
  assert.ok(!JSON.stringify(summary).includes('test-access'));
  assert.equal(
    createServerEnvironment(
      { ...fixture, MINIO_ASSET_PUBLIC_BASE_URL: env.CDN_BASE_URL + '/' },
      'a'.repeat(32),
    ).env.CDN_BASE_URL,
    env.CDN_BASE_URL,
  );
  assert.throws(
    () => createServerEnvironment({ ...fixture, MINIO_SECRET_ACCESS_KEY: '' }, 'a'.repeat(32)),
    /MINIO_SECRET_ACCESS_KEY/,
  );
});

test('static/local: environment serialization is lossless and rejects line injection', () => {
  const { env } = createServerEnvironment(fixture, 'a'.repeat(32));
  env.MINIO_SECRET_KEY = 'test # $ special chars';
  assert.deepEqual({ ...parseEnv(serializeServerEnvironment(env)) }, env);
  assert.throws(
    () => serializeServerEnvironment({ MINIO_SECRET_KEY: 'secret\nINJECTED=yes' }),
    /Invalid/,
  );
});

test('static/local: Vault bootstrap never overwrites an existing server environment file', async () => {
  const directory = `dist/vault-test-fixtures/${randomUUID()}`;
  await mkdir(directory, { recursive: true });
  const path = `${directory}/test.env`;
  await writeServerEnvironment(path, { TEST_VALUE: 'test-only-value' });
  const original = await readFile(path, 'utf8');
  await assert.rejects(
    writeServerEnvironment(path, { TEST_VALUE: 'replacement' }),
    /not been overwritten/,
  );
  assert.equal(await readFile(path, 'utf8'), original);
});
