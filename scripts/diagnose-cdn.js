import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs, parseEnv } from 'node:util';
import { createHash } from 'node:crypto';
import { GetBucketPolicyCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { loadConfig } from '../server/config.js';
import { createS3Client } from '../server/storage.js';

const { values } = parseArgs({ options: { evidence: { type: 'string' } } });
if (!values.evidence) throw new Error('Specify --evidence with the failed upload evidence.json.');
const proof = JSON.parse(await readFile(values.evidence, 'utf8'));
const config = loadConfig(parseEnv(await readFile('.env', 'utf8')));
const encodedKey = proof.objectKey.split('/').map(encodeURIComponent).join('/');
const candidates = [
  proof.url,
  `${config.cdnBaseUrl}/${encodeURIComponent(config.bucket)}/${encodedKey}`,
  `${config.endpoint}/${encodeURIComponent(config.bucket)}/${encodedKey}`,
];
const findings = { objectKey: proof.objectKey, bucket: config.bucket, urls: [] };
for (const url of [...new Set(candidates)]) {
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
    const body = Buffer.from(await response.arrayBuffer());
    const result = {
      url,
      status: response.status,
      contentType: response.headers.get('content-type'),
    };
    if (response.ok) {
      result.bytes = body.length;
      result.matchesSource = createHash('sha256').update(body).digest('hex') === proof.sourceSha256;
    } else {
      // Only known error fields; do not dump XML/request headers.
      result.errorCode = body.toString().match(/<Code>([A-Za-z0-9]+)<\/Code>/)?.[1];
    }
    findings.urls.push(result);
  } catch (error) {
    findings.urls.push({ url, errorType: error.name });
  }
}
const client = createS3Client(config);
try {
  try {
    const object = await client.send(
      new GetObjectCommand({ Bucket: config.bucket, Key: proof.objectKey }),
      { abortSignal: AbortSignal.timeout(15_000) },
    );
    const bytes = await object.Body.transformToByteArray();
    findings.authenticatedObject = {
      status: object.$metadata.httpStatusCode,
      bytes: bytes.length,
      matchesSource: createHash('sha256').update(bytes).digest('hex') === proof.sourceSha256,
    };
  } catch (error) {
    findings.authenticatedObject = {
      status: error.$metadata?.httpStatusCode,
      errorType: error.name,
    };
  }
  try {
    const response = await client.send(new GetBucketPolicyCommand({ Bucket: config.bucket }), {
      abortSignal: AbortSignal.timeout(15_000),
    });
    const policy = JSON.parse(response.Policy);
    findings.policy = {
      status: response.$metadata.httpStatusCode,
      statements: policy.Statement.map((entry) => ({
        effect: entry.Effect,
        action: entry.Action,
        resource: entry.Resource,
        anonymous:
          entry.Principal === '*' ||
          entry.Principal?.AWS === '*' ||
          entry.Principal?.AWS?.includes?.('*'),
        hasConditions: Boolean(entry.Condition),
      })),
    };
  } catch (error) {
    findings.policy = { status: error.$metadata?.httpStatusCode, errorType: error.name };
  }
} finally {
  client.destroy();
}
const destination = values.evidence.replace(/evidence\.json$/, 'cdn-diagnosis.json');
await writeFile(destination, JSON.stringify(findings, null, 2));
console.log(JSON.stringify({ ...findings, artifact: destination }, null, 2));
