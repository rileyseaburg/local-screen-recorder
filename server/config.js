function integer(env, key, fallback, min, max) {
  const value = Number(env[key] || fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`${key} must be an integer between ${min} and ${max}.`);
  return value;
}

function httpUrl(value, name, httpsOnly = false) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid URL.`);
  }
  if (
    !(httpsOnly ? ['https:'] : ['http:', 'https:']).includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      `${name} must use ${httpsOnly ? 'HTTPS' : 'HTTP or HTTPS'} without credentials, query, or fragment.`,
    );
  }
  return url.href.replace(/\/+$/, '');
}

export function loadConfig(env = process.env) {
  const required = (key) => {
    const value = env[key]?.trim();
    if (!value) throw new Error(`Set ${key} in .env before starting the server.`);
    return value;
  };
  const token = required('UPLOAD_TOKEN');
  if (token.length < 32 || /\s/.test(token))
    throw new Error('UPLOAD_TOKEN must contain at least 32 characters and no whitespace.');
  const ids = required('EXTENSION_IDS')
    .split(',')
    .map((id) => id.trim());
  if (!ids.every((id) => /^[a-p]{32}$/.test(id)))
    throw new Error('EXTENSION_IDS must contain comma-separated Chrome/Edge extension IDs.');
  const bucket = env.MINIO_BUCKET || 'recordings';
  if (
    !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
    bucket.includes('..') ||
    /^\d+\.\d+\.\d+\.\d+$/.test(bucket)
  )
    throw new Error('MINIO_BUCKET must be a valid S3 bucket name.');
  const endpoint = httpUrl(env.MINIO_ENDPOINT || 'http://192.168.50.223:9000', 'MINIO_ENDPOINT');
  if (new URL(endpoint).pathname !== '/')
    throw new Error('MINIO_ENDPOINT must not include a path.');
  return {
    host: env.HOST || '127.0.0.1',
    port: integer(env, 'PORT', 8787, 1, 65535),
    token,
    allowedOrigins: new Set(ids.map((id) => `chrome-extension://${id}`)),
    endpoint,
    region: env.MINIO_REGION || 'us-east-1',
    bucket,
    accessKeyId: required('MINIO_ACCESS_KEY'),
    secretAccessKey: required('MINIO_SECRET_KEY'),
    cdnBaseUrl: httpUrl(
      env.CDN_BASE_URL || 'https://cdn.spotlessbinco.com/recordings',
      'CDN_BASE_URL',
      true,
    ),
    maxUploadBytes: integer(env, 'MAX_UPLOAD_MB', 1024, 1, 5120) * 1024 * 1024,
    maxConcurrentUploads: integer(env, 'MAX_CONCURRENT_UPLOADS', 2, 1, 20),
    uploadTimeoutMs: integer(env, 'UPLOAD_TIMEOUT_MINUTES', 30, 1, 120) * 60 * 1000,
  };
}

export function publicUrl(config, key) {
  return `${config.cdnBaseUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;
}
