import { mkdir, writeFile } from 'node:fs/promises';
import {
  HeadBucketCommand,
  CreateBucketCommand,
  GetBucketPolicyCommand,
  PutBucketPolicyCommand,
} from '@aws-sdk/client-s3';
import { loadConfig } from '../server/config.js';
import { createS3Client } from '../server/storage.js';

const config = loadConfig();
const client = createS3Client(config);
try {
  try {
    await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
    console.log(`Bucket ${config.bucket} already exists; reusing it.`);
  } catch (error) {
    if (error.$metadata?.httpStatusCode !== 404) throw error;
    await client.send(new CreateBucketCommand({ Bucket: config.bucket }));
    console.log(`Created private bucket ${config.bucket}.`);
  }
  if (process.argv.includes('--public-read')) {
    let policy = { Version: '2012-10-17', Statement: [] };
    try {
      const previous = await client.send(new GetBucketPolicyCommand({ Bucket: config.bucket }));
      policy = JSON.parse(previous.Policy);
      await mkdir('dist', { recursive: true });
      const backup = `dist/bucket-policy-before-${Date.now()}.json`;
      await writeFile(backup, JSON.stringify(policy, null, 2));
      console.log(`Previous policy backed up at ${backup}.`);
    } catch (error) {
      if (!['NoSuchBucketPolicy', 'NoSuchPolicy'].includes(error.name)) throw error;
    }
    const sid = 'SpotlessCapturePublicVideoRead';
    const statements = Array.isArray(policy.Statement) ? policy.Statement : [policy.Statement];
    policy.Statement = [
      ...statements.filter((entry) => entry.Sid !== sid),
      {
        Sid: sid,
        Effect: 'Allow',
        Principal: '*',
        Action: ['s3:GetObject'],
        Resource: [`arn:aws:s3:::${config.bucket}/videos/*`],
      },
    ];
    await client.send(
      new PutBucketPolicyCommand({ Bucket: config.bucket, Policy: JSON.stringify(policy) }),
    );
    console.log(
      `PUBLIC READ enabled for ${config.bucket}/videos/* only. No public list, upload, or delete access was added.`,
    );
  } else
    console.log(
      'No policy changed. Use an authenticated CDN origin, or explicitly rerun with --public-read for public video links.',
    );
} catch (error) {
  console.error(
    `Bucket setup failed: ${error.name}. Check configuration, network, and administrative bucket permissions.`,
  );
  process.exitCode = 1;
} finally {
  client.destroy();
}
