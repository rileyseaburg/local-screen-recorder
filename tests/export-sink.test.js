import test from 'node:test';
import assert from 'node:assert/strict';
import { createExportSink } from '../extension/lib/export-sink.js';

class Target {
  constructor(stream) {
    this.writer = stream.getWriter();
  }
}

test('mocked local: export sink preserves order and waits for chunk persistence', async () => {
  let finish;
  const saved = [];
  const sink = createExportSink(
    Target,
    (chunk) =>
      new Promise((resolve) => {
        saved.push(chunk);
        finish = resolve;
      }),
  );
  let written = false;
  const writing = sink.target.writer
    .write({ data: new Uint8Array([1, 2]), position: 0 })
    .then(() => {
      written = true;
    });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(written, false);
  assert.equal(sink.size, 2);
  assert.equal(saved[0].type, 'video/mp4');
  assert.deepEqual([...new Uint8Array(await saved[0].arrayBuffer())], [1, 2]);
  finish();
  await writing;
  await sink.target.writer.close();
});

test('mocked local: export sink rejects wrong offsets, oversize data and cancellation', async () => {
  const wrong = createExportSink(Target, () => assert.fail('Unexpected write'));
  await assert.rejects(
    wrong.target.writer.write({ data: new Uint8Array(1), position: 1 }),
    /nonsequential/,
  );
  const large = createExportSink(Target, () => assert.fail('Unexpected write'));
  await assert.rejects(
    large.target.writer.write({ data: { byteLength: 1024 ** 3 + 1 }, position: 0 }),
    /1 GB/,
  );
  const controller = new AbortController();
  controller.abort();
  const cancelled = createExportSink(
    Target,
    () => assert.fail('Unexpected write'),
    controller.signal,
  );
  await assert.rejects(cancelled.target.writer.write({ data: new Uint8Array(1), position: 0 }), {
    name: 'AbortError',
  });
});
