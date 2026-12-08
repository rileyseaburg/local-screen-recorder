import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { loadConfig } from './config.js';

export function createServerEnvironment(secret, extensionId) {
  const take = (name) => {
    if (typeof secret[name] !== 'string' || !secret[name].trim()) {
      throw new Error(`Vault secret is missing a nonempty string field: ${name}.`);
    }
    return secret[name];
  };
  if (!/^[a-p]{32}$/.test(extensionId || '')) {
    throw new Error('Specify the installed extension ID with --extension-id.');
  }
  const bucket = take('MINIO_ASSET_BUCKET');
  let publicBase;
  try {
    publicBase = new URL(take('MINIO_ASSET_PUBLIC_BASE_URL'));
  } catch {
    throw new Error('MINIO_ASSET_PUBLIC_BASE_URL must be a valid URL.');
  }
  const suffix = `/${encodeURIComponent(bucket)}`;
  const basePath = publicBase.pathname.replace(/\/+$/, '');
  if (!basePath.endsWith(suffix)) publicBase.pathname = `${basePath}${suffix}`;
  const env = {
    // MINIO_ASSET_PUBLIC_BASE_URL identifies the public MinIO service; this
    // application's CDN_BASE_URL must include the bucket's path as well.
    HOST: '127.0.0.1',
    PORT: '8787',
    UPLOAD_TOKEN: randomBytes(32).toString('hex'),
    EXTENSION_IDS: extensionId,
    MINIO_ENDPOINT: take('MINIO_ENDPOINT'),
    MINIO_REGION: take('MINIO_REGION'),
    MINIO_BUCKET: bucket,
    MINIO_ACCESS_KEY: take('MINIO_ACCESS_KEY_ID'),
    MINIO_SECRET_KEY: take('MINIO_SECRET_ACCESS_KEY'),
    CDN_BASE_URL: publicBase.href.replace(/\/+$/, ''),
    MAX_UPLOAD_MB: '1024',
    MAX_CONCURRENT_UPLOADS: '2',
    UPLOAD_TIMEOUT_MINUTES: '30',
  };
  const config = loadConfig(env);
  return {
    env,
    summary: {
      endpoint: config.endpoint,
      bucket: config.bucket,
      region: config.region,
      publicBaseUrl: config.cdnBaseUrl,
    },
  };
}

export function serializeServerEnvironment(env) {
  const text =
    Object.entries(env)
      .map(([name, value]) => {
        if (!/^[A-Z_]+$/.test(name) || /[\r\n\0]/.test(value))
          throw new Error('Invalid environment configuration.');
        const quote = !value.includes("'") ? "'" : !value.includes('"') ? '"' : null;
        if (!quote)
          throw new Error(`Cannot safely serialize ${name}. Configure this value manually.`);
        return `${name}=${quote}${value}${quote}`;
      })
      .join('\n') + '\n';
  const roundTrip = parseEnv(text);
  if (Object.keys(env).some((name) => roundTrip[name] !== env[name])) {
    throw new Error('Environment serialization was not lossless. No file was written.');
  }
  return '# Server-only configuration imported from Vault. Do not commit or share.\n' + text;
}

export async function writeServerEnvironment(path, env) {
  const text = serializeServerEnvironment(env);
  try {
    await writeFile(path, text, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error('The server .env already exists; it has not been overwritten.');
    throw new Error('Could not create the server environment file. Check local permissions.');
  }
}
