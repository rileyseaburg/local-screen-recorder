import { readVaultSecret } from '../server/vault.js';
import { createServerEnvironment, writeServerEnvironment } from '../server/vault-config.js';
import { parseArgs } from 'node:util';

async function hiddenToken() {
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdout.write('Vault token (hidden input ready): ');
  return new Promise((resolve, reject) => {
    let value = '';
    let finished = false;
    const done = (error) => {
      if (finished) return;
      finished = true;
      process.stdin.off('data', onData);
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
      process.stdin.destroy();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value.trim());
    };
    const onData = (chunk) => {
      for (const char of chunk.toString()) {
        if (char === '\u0003') return done(new Error('Cancelled.'));
        if (char === '\r' || char === '\n') return done();
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
        if (value.length > 4096) return done(new Error('Token input is too long.'));
      }
    };
    process.stdin.on('data', onData);
    process.stdin.once('end', () => done(new Error('Token input was closed.')));
  });
}

try {
  const { values } = parseArgs({
    options: {
      'write-env': { type: 'boolean', default: false },
      'extension-id': { type: 'string' },
    },
  });
  const token = await hiddenToken();
  const address = 'https://vault.spotlessbinco.com';
  const secretPath = 'spotlessbinco-api/minio';
  const { data, version } = await readVaultSecret({
    address,
    token,
    mount: 'kv',
    secretPath,
  });
  console.log(
    JSON.stringify(
      {
        status: 'secret-read',
        address,
        path: `kv/data/${secretPath}`,
        version,
        fields: Object.keys(data).sort(),
      },
      null,
      2,
    ),
  );
  if (values['write-env']) {
    const { env, summary } = createServerEnvironment(data, values['extension-id']);
    await writeServerEnvironment('.env', env);
    console.log(
      JSON.stringify({ status: 'server-config-created', path: '.env', ...summary }, null, 2),
    );
  } else {
    const { summary } = createServerEnvironment(data, 'a'.repeat(32));
    console.log(JSON.stringify({ status: 'storage-config', ...summary }, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
