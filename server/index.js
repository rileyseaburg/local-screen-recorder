import { loadConfig } from './config.js';
import { createStorage } from './storage.js';
import { createApp } from './app.js';

try {
  const config = loadConfig();
  const storage = createStorage(config);
  const server = createApp(config, storage).listen(config.port, config.host, () => {
    console.log(`Local Screen Recorder upload server: http://${config.host}:${config.port}`);
    console.log('Storage credentials stay on this server. Use HTTPS for non-localhost clients.');
  });
  server.requestTimeout = config.uploadTimeoutMs;
  server.headersTimeout = 30_000;
  server.on('error', (error) => {
    console.error(`Server error: ${error.code || error.name}`);
    process.exitCode = 1;
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close(() => {
        storage.close();
        process.exit(0);
      });
      setTimeout(() => {
        storage.close();
        process.exit(1);
      }, 15_000).unref();
    });
  }
} catch (error) {
  console.error(`Configuration error: ${error.message}`);
  process.exitCode = 1;
}
