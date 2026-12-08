import { test as base, expect, chromium } from '@playwright/test';
// Import and occurrence regressions exercise visible controls, not seeded masks.
async function importOccurrenceFixture(page) {
  await page
    .locator('#import-video-file')
    .setInputFiles(resolve('tests/fixtures/ocr-occurrences.webm'));
  await expect(page.locator('#import-status')).toContainText('Imported locally', {
    timeout: 20_000,
  });
  await page.getByRole('button', { name: 'Redact PII', exact: true }).click();
  await expect(page.locator('#redaction-dialog')).toBeVisible();
}

function registerOccurrenceTests() {
  test('mocked local: slow encoder preserves full timestamped UI export duration', async ({
    studio,
  }, testInfo) => {
    const { page, errors } = studio;
    await importOccurrenceFixture(page);
    // Delay actual encoding work, without changing source timestamps or output.
    await page.evaluate(() => {
      const encode = VideoEncoder.prototype.encode;
      let remaining = 30;
      VideoEncoder.prototype.encode = function (...args) {
        if (remaining-- > 0) {
          const until = performance.now() + 40;
          while (performance.now() < until) {
            /* CPU contention */
          }
        }
        return encode.apply(this, args);
      };
    });
    const sourceDuration = await page.locator('#redaction-source').evaluate((v) => v.duration);
    await page.locator('#redaction-cover').click();
    await page.locator('#redaction-export').click();
    await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 30_000 });
    const encodedDuration = await page.locator('#review-player').evaluate((v) => v.duration);
    await writeFile(
      testInfo.outputPath('duration.json'),
      JSON.stringify({ sourceDuration, encodedDuration }, null, 2),
    );
    expect(Math.abs(encodedDuration - sourceDuration)).toBeLessThan(0.5);
    expect(encodedDuration).toBeGreaterThan(4.5);
    await page.locator('#review-approve').click();
    const download = page.waitForEvent('download');
    await page
      .locator('.recording-card')
      .filter({ hasText: 'Reviewed redacted copy' })
      .getByRole('button', { name: 'Download', exact: true })
      .click();
    await (await download).saveAs(testInfo.outputPath('delayed-export.mp4'));
    expect(errors).toEqual([]);
  });

  test('mocked local: UI import and occurrence search cover duplicates and reappearances in MP4', async ({
    studio,
  }, testInfo) => {
    const { page, errors } = studio;
    test.setTimeout(180_000);
    await importOccurrenceFixture(page);
    await page.locator('#redaction-find-text').fill('Example Person');
    await page.locator('#redaction-find-all').click();
    await expect(page.locator('#redaction-find-status')).toContainText('Search finished', {
      timeout: 120_000,
    });
    const count = await page.locator('#redaction-track option').count();
    expect(count).toBeGreaterThanOrEqual(3);
    await expect(page.locator('#redaction-export')).toBeDisabled();
    for (let i = 0; i < count; i++) {
      await page.locator('#redaction-track').selectOption(String(i));
      await page.locator('#redaction-auto-review').click();
    }
    await page.locator('#redaction-export').click();
    await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 30_000 });
    const samples = [];
    for (const time of [0.5, 2.5, 4.5]) {
      await page.locator('#review-player').evaluate(
        (v, t) =>
          new Promise((resolve) => {
            v.pause();
            v.onseeked = resolve;
            v.currentTime = t;
          }),
        time,
      );
      samples.push(
        await page.locator('#review-player').evaluate((v) => {
          const c = document.createElement('canvas');
          c.width = v.videoWidth;
          c.height = v.videoHeight;
          const ctx = c.getContext('2d');
          ctx.drawImage(v, 0, 0);
          const pixel = (x, y) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
          return {
            time: v.currentTime,
            first: pixel(130, 100),
            duplicate: pixel(130, 145),
            returned: pixel(420, 208),
          };
        }),
      );
    }
    await writeFile(
      testInfo.outputPath('occurrence-pixels.json'),
      JSON.stringify(samples, null, 2),
    );
    expect(Math.max(...samples[0].first)).toBeLessThan(14);
    expect(Math.max(...samples[0].duplicate)).toBeLessThan(14);
    expect(Math.min(...samples[1].first)).toBeGreaterThan(24);
    expect(Math.min(...samples[1].duplicate)).toBeGreaterThan(24);
    expect(Math.max(...samples[2].returned)).toBeLessThan(14);
    await page.locator('#review-approve').click();
    const download = page.waitForEvent('download');
    await page
      .locator('.recording-card')
      .filter({ hasText: 'Reviewed redacted copy' })
      .getByRole('button', { name: 'Download', exact: true })
      .click();
    await (await download).saveAs(testInfo.outputPath('occurrences.mp4'));
    expect(errors).toEqual([]);
  });

  test('mocked local: cancelling occurrence search does not commit partial boxes', async ({
    studio,
  }) => {
    const { page, errors } = studio;
    await importOccurrenceFixture(page);
    await page.locator('#redaction-find-text').fill('Example Person');
    await page.locator('#redaction-find-all').click();
    await page.locator('#redaction-cancel').click();
    await expect(page.locator('#redaction-find-status')).toContainText('cancelled');
    await expect(page.locator('#redaction-track option')).toHaveCount(0);
    await expect(page.locator('#redaction-find-all')).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test('mocked local: UI import rejects disguised video without adding a library entry', async ({
    studio,
  }) => {
    const { page, errors } = studio;
    await page.locator('#import-video-file').setInputFiles({
      name: 'invalid.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from('not a video'),
    });
    await expect(page.locator('#import-status')).toContainText('Import failed');
    await expect(page.locator('.recording-card')).toHaveCount(0);
    await expect(page.locator('#start')).toBeEnabled();
    expect(errors).toEqual([]);
  });
}

import { resolve } from 'node:path';
import { writeFile, readFile, cp } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const test = base.extend({
  studio: async ({}, use, testInfo) => {
    let path = resolve('extension');
    if (testInfo.title.includes('floating panel')) {
      path = testInfo.outputPath('extension-fixture');
      await cp(resolve('extension'), path, { recursive: true });
      const manifest = JSON.parse(await readFile(resolve(path, 'manifest.json'), 'utf8'));
      // Test-only host grant substitutes for the real toolbar activeTab gesture.
      manifest.host_permissions = ['https://panel.example.test/*'];
      await writeFile(resolve(path, 'manifest.json'), JSON.stringify(manifest));
      const workerPath = resolve(path, 'background.js');
      await writeFile(
        workerPath,
        (await readFile(workerPath, 'utf8')) +
          '\nimport { openPanel } from "./overlay-controller.js"; globalThis.testOpenPanel = openPanel;\n',
      );
    }
    // Keep Windows IndexedDB paths below MAX_PATH, even for long test/report names.
    const profileId = createHash('sha256').update(testInfo.testId).digest('hex').slice(0, 12);
    const profile = resolve(
      testInfo.project.outputDir,
      'profiles',
      `${profileId}-${testInfo.retry}`,
    );
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      viewport: { width: 1440, height: 1100 },
      args: [`--disable-extensions-except=${path}`, `--load-extension=${path}`],
    });
    await context.tracing.start({ screenshots: false, snapshots: true, sources: true });
    let worker = context.serviceWorkers()[0];
    if (!worker) worker = await context.waitForEvent('serviceworker');
    const id = new URL(worker.url()).host;
    await context.addInitScript(() => {
      // Mock devices, not MediaRecorder or IndexedDB: exercise actual encoding/storage.
      if (!navigator.mediaDevices) return; // about:blank has no capture API.
      const streams = [];
      window.testStreams = streams;
      navigator.mediaDevices.getDisplayMedia = async () => {
        if (window.denyCapture) throw new DOMException('Declined', 'NotAllowedError');
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 360;
        const ctx = canvas.getContext('2d');
        let frame = 0;
        setInterval(() => {
          ctx.fillStyle = '#213f35';
          ctx.fillRect(0, 0, 640, 360);
          ctx.fillStyle = '#d6ef9b';
          ctx.font = '30px sans-serif';
          ctx.fillText(`Mocked screen ${frame++}`, 30, 180);
        }, 33);
        const stream = canvas.captureStream(30);
        streams.push(stream);
        return stream;
      };
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        if (constraints.video?.mandatory?.chromeMediaSource === 'desktop') {
          window.testDesktopConstraints = constraints;
          return navigator.mediaDevices.getDisplayMedia();
        }
        if (window.denyMic) throw new DOMException('Declined', 'NotAllowedError');
        const audio = new AudioContext();
        const oscillator = audio.createOscillator();
        const output = audio.createMediaStreamDestination();
        oscillator.connect(output);
        oscillator.start();
        streams.push(output.stream);
        return output.stream;
      };
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('dialog', (dialog) => dialog.accept());
    try {
      await page.goto(`chrome-extension://${id}/recorder.html`);
      await expect(page.locator('#start')).toBeEnabled({ timeout: 15_000 });
      await use({ page, context, id, errors, worker });
    } finally {
      await context.tracing.stop({ path: testInfo.outputPath('trace.zip') });
      await context.close();
    }
  },
});

registerOccurrenceTests();

test('mocked local: moving masks cover scrolling PII and a separate page segment in encoded frames', async ({
  studio,
}, testInfo) => {
  const { page, errors } = studio;
  const fixtureBytes = [...(await readFile('tests/fixtures/moving-boxes.webm'))];
  const result = await page.evaluate(async (bytes) => {
    const { exportRedacted } = await import('./lib/redaction.js');
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    // Fixed source timestamps: wall-clock MediaRecorder fixture generation can
    // shift the page transition under load, invalidating the masks being tested.
    const source = new Blob([new Uint8Array(bytes)], { type: 'video/webm' });
    const edited = [];
    const masks = [
      {
        start: 0,
        end: 1.3,
        motion: 'linear',
        keyframes: [
          { time: 0, x: 50 / 640, y: 210 / 360, width: 150 / 640, height: 90 / 360 },
          { time: 1.2, x: 50 / 640, y: 90 / 360, width: 150 / 640, height: 90 / 360 },
        ],
      },
      {
        start: 1.1,
        end: 3,
        motion: 'hold',
        keyframes: [{ time: 1.1, x: 400 / 640, y: 50 / 360, width: 150 / 640, height: 100 / 360 }],
      },
    ];
    await exportRedacted({
      blob: source,
      masks,
      removeAudio: true,
      duration: 2.3,
      onChunk: (chunk) => {
        edited.push(chunk);
      },
    });
    const output = new Blob(edited, { type: 'video/mp4' });
    const inspect = async (blob) => {
      const video = document.createElement('video');
      video.muted = true;
      document.body.append(video);
      const url = URL.createObjectURL(blob);
      video.src = url;
      const samples = [];
      const sample = () => {
        ctx.drawImage(video, 0, 0, 640, 360);
        const rgba = ctx.getImageData(0, 0, 640, 360).data;
        let red = 0,
          green = 0;
        for (let i = 0; i < rgba.length; i += 4) {
          if (rgba[i] > 180 && rgba[i + 1] < 80 && rgba[i + 2] < 80) red++;
          if (rgba[i + 1] > 65 && rgba[i] < 65 && rgba[i + 2] < 100) green++;
        }
        samples.push({ time: video.currentTime, red, green });
        if (!video.ended) video.requestVideoFrameCallback(sample);
      };
      video.requestVideoFrameCallback(sample);
      const ended = new Promise((resolve) => {
        video.onended = resolve;
      });
      await video.play();
      await ended;
      video.remove();
      URL.revokeObjectURL(url);
      return samples;
    };
    return {
      original: await inspect(source),
      redacted: await inspect(output),
      masks,
      sourceBytes: [...new Uint8Array(await source.arrayBuffer())],
      bytes: [...new Uint8Array(await output.arrayBuffer())],
    };
  }, fixtureBytes);
  await writeFile(testInfo.outputPath('motion-source.webm'), Buffer.from(result.sourceBytes));
  await writeFile(testInfo.outputPath('moving-redacted.mp4'), Buffer.from(result.bytes));
  const { bytes, sourceBytes, ...proof } = result;
  await writeFile(testInfo.outputPath('motion-pixel-proof.json'), JSON.stringify(proof, null, 2));
  expect(result.original.some((frame) => frame.red > 1000)).toBe(true);
  expect(result.redacted.length).toBeGreaterThan(20);
  for (const frame of result.redacted) {
    expect(frame.red).toBe(0);
    expect(frame.green).toBeGreaterThan(100_000);
  }
  expect(errors).toEqual([]);
});

test('mocked local: editor stores repositioned keyframes and separate time ranges', async ({
  studio,
}) => {
  const { page } = studio;
  await record(page);
  await page.getByRole('button', { name: 'Redact PII' }).click();
  await page.locator('#redaction-cover').click();
  await page.locator('#redaction-seek').evaluate((input) => {
    input.value = '0.6';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect
    .poll(() => page.locator('#redaction-source').evaluate((video) => video.currentTime))
    .toBeGreaterThan(0.5);
  await page.locator('#redaction-keyframe').click();
  await page.locator('#redaction-canvas').scrollIntoViewIfNeeded();
  const bounds = await page.locator('#redaction-canvas').boundingBox();
  await page.mouse.move(bounds.x + bounds.width * 0.2, bounds.y + bounds.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.5);
  await page.mouse.up();
  await expect(page.locator('#redaction-track')).toContainText('2 position(s)');
  await page.locator('#redaction-from').fill('0.2');
  await page.locator('#redaction-from').press('Tab');
  await page.locator('#redaction-motion').selectOption('hold');
  await page.locator('#redaction-export').click();
  await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 90_000 });
  const segment = await page.evaluate(
    async () =>
      (await (await import('./lib/db.js')).listRecordings()).find((row) => row.redaction).redaction
        .masks[0],
  );
  expect(segment.keyframes).toHaveLength(2);
  expect(segment.start).toBe(0.2);
  expect(segment.motion).toBe('hold');
});

test('mocked local: preview clock and new boxes keep their nonzero playhead timestamps', async ({
  studio,
}, testInfo) => {
  const { page, errors } = studio;
  await page.locator('#recording-title').fill('Timestamp fixture');
  await page.locator('#start').click();
  await expect(page.locator('#capture-status')).toHaveText('RECORDING');
  await page.waitForTimeout(3200);
  await page.locator('#stop').click();
  await expect(page.locator('.recording-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Redact PII' }).click();
  await page.evaluate(() => {
    window.previewNumbers = [];
    const context = document.getElementById('redaction-canvas').getContext('2d');
    const original = context.fillText.bind(context);
    context.fillText = (text, ...args) => {
      window.previewNumbers.push(String(text));
      original(text, ...args);
    };
  });
  await page.locator('#redaction-play').click();
  await expect
    .poll(() => page.locator('#redaction-source').evaluate((video) => video.currentTime))
    .toBeGreaterThan(0.3);
  await page.locator('#redaction-new').click();
  const firstTime = await page.locator('#redaction-source').evaluate((video) => video.currentTime);
  await expect(page.locator('#redaction-source')).toHaveJSProperty('paused', true);
  await expect(page.locator('#redaction-time')).toHaveText(`${firstTime.toFixed(2)}s`);
  await expect(page.locator('#redaction-new')).toContainText(`${firstTime.toFixed(2)}s`);
  const draw = async (left, top, right, bottom) => {
    await page.locator('#redaction-canvas').scrollIntoViewIfNeeded();
    const bounds = await page.locator('#redaction-canvas').boundingBox();
    await page.mouse.move(bounds.x + left * bounds.width, bounds.y + top * bounds.height);
    await page.mouse.down();
    await page.mouse.move(bounds.x + right * bounds.width, bounds.y + bottom * bounds.height, {
      steps: 5,
    });
    await page.mouse.up();
  };
  await draw(0.1, 0.1, 0.35, 0.35);
  expect(Number(await page.locator('#redaction-from').inputValue())).toBeCloseTo(firstTime, 2);
  await expect(page.locator('#redaction-keyframes')).toContainText(`${firstTime.toFixed(2)}s`);
  await page.waitForTimeout(250);
  await expect(page.locator('#redaction-time')).toHaveText(`${firstTime.toFixed(2)}s`);
  const seek = async (time) => {
    await page.locator('#redaction-position').fill(String(time));
    await page.locator('#redaction-position').press('Enter');
    await expect(page.locator('#redaction-source')).toHaveJSProperty('seeking', false);
    await expect(page.locator('#redaction-time')).toHaveText(`${time.toFixed(2)}s`);
  };
  await seek(1.8);
  await page.locator('#redaction-new').click();
  await draw(0.5, 0.5, 0.7, 0.7);
  expect(Number(await page.locator('#redaction-from').inputValue())).toBeCloseTo(1.8, 2);
  await expect(page.locator('#redaction-track')).toContainText('1.80s –');
  await expect
    .poll(() => page.evaluate(() => [...new Set(window.previewNumbers)].sort()))
    .toEqual(['1', '2']);
  await page.locator('#redaction-track').selectOption('0');
  await seek(2.4);
  await page.locator('#redaction-keyframe').click();
  await draw(0.2, 0.2, 0.4, 0.4);
  await expect(page.locator('#redaction-keyframes')).toContainText('2.40s');
  await page.locator('#redaction-export').click();
  await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 90_000 });
  const masks = await page.evaluate(
    async () =>
      (await (await import('./lib/db.js')).listRecordings()).find((row) => row.redaction).redaction
        .masks,
  );
  expect(masks).toHaveLength(2);
  expect(masks[0].start).toBeCloseTo(firstTime, 2);
  expect(masks[0].keyframes.map((frame) => frame.time)).toEqual([firstTime, 2.4]);
  expect(masks[1].start).toBe(1.8);
  expect(masks[1].keyframes[0].time).toBe(1.8);
  expect(masks.flatMap((mask) => mask.keyframes).every((frame) => frame.time > 0)).toBe(true);
  await writeFile(
    testInfo.outputPath('timestamp-proof.json'),
    JSON.stringify({ firstTime, masks }, null, 2),
  );
  expect(errors).toEqual([]);
});

test('mocked local: cover-frame starts at scrubbed timestamp and invalid timestamp is rejected', async ({
  studio,
}) => {
  const { page, errors } = studio;
  await record(page);
  await page.getByRole('button', { name: 'Redact PII' }).click();
  await page.locator('#redaction-seek').evaluate((input) => {
    input.value = '.65';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#redaction-time')).toHaveText('0.65s');
  await expect(page.locator('#redaction-source')).toHaveJSProperty('seeking', false);
  await page.locator('#redaction-cover').click();
  expect(Number(await page.locator('#redaction-from').inputValue())).toBe(0.65);
  await expect(page.locator('#redaction-keyframes')).toContainText('0.65s');
  await page.locator('#redaction-position').fill('9999');
  await page.locator('#redaction-position').press('Enter');
  await expect(page.locator('#redaction-status')).toContainText('Choose a timestamp between');
  await expect(page.locator('#redaction-time')).toHaveText('0.65s');
  expect(errors).toEqual([]);
});

test('mocked local: visible timeline steps and selected-box keyboard nudges do not conflict', async ({
  studio,
}) => {
  const { page, errors } = studio;
  await record(page);
  await page.getByRole('button', { name: 'Redact PII' }).click();
  await expect(page.locator('#redaction-back')).toBeVisible();
  await expect(page.locator('#redaction-forward')).toBeVisible();
  const toolbar = await page.locator('.redaction-timeline').boundingBox();
  const canvas = await page.locator('#redaction-canvas').boundingBox();
  expect(toolbar.y).toBeLessThan(canvas.y);
  await page.locator('#redaction-canvas').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#redaction-time')).toHaveText('0.50s');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('#redaction-time')).toHaveText('0.60s');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#redaction-time')).toHaveText('0.10s');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#redaction-time')).toHaveText('0.00s');
  await page.locator('#redaction-name').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#redaction-time')).toHaveText('0.00s');
  await page.locator('#redaction-forward').click();
  await expect(page.locator('#redaction-time')).toHaveText('0.50s');
  await expect(page.locator('#redaction-source')).toHaveJSProperty('seeking', false);
  await page.locator('#redaction-canvas').scrollIntoViewIfNeeded();
  const bounds = await page.locator('#redaction-canvas').boundingBox();
  await page.mouse.move(bounds.x + bounds.width * 0.1, bounds.y + bounds.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.3, bounds.y + bounds.height * 0.3);
  await page.mouse.up();
  await expect(page.locator('#redaction-keyboard-mode')).toContainText('Box 1 selected');
  await page.locator('#redaction-canvas').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(page.locator('#redaction-time')).toHaveText('0.50s');
  await page.keyboard.press('Escape');
  await expect(page.locator('#redaction-dialog')).toBeVisible();
  await expect(page.locator('#redaction-keyboard-mode')).toContainText('step 0.5s');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#redaction-time')).toHaveText('1.00s');
  await page.locator('#redaction-export').click();
  await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 90_000 });
  const box = await page.evaluate(
    async () =>
      (await (await import('./lib/db.js')).listRecordings()).find((row) => row.redaction).redaction
        .masks[0].keyframes[0],
  );
  expect(box.time).toBe(0.5);
  expect(box.x).toBeCloseTo(0.1 + 1 / 640, 2);
  expect(box.y).toBeCloseTo(0.1 + 10 / 360, 2);
  expect(errors).toEqual([]);
});

async function trackingFixture(page, disappear = false) {
  const source = await readFile(`tests/fixtures/ocr-${disappear ? 'disappearing' : 'moving'}.webm`);
  await page.evaluate(
    async (bytes) => {
      const db = await import('./lib/db.js');
      const blob = new Blob([new Uint8Array(bytes)], { type: 'video/webm' });
      await db.saveRecording({
        id: crypto.randomUUID(),
        title: 'Tracking fixture',
        state: 'ready',
        duration: 1.5,
        size: blob.size,
        mimeType: 'video/webm',
        createdAt: Date.now(),
      });
      const row = (await db.listRecordings()).find((row) => row.title === 'Tracking fixture');
      await db.saveChunk(row.id, 0, blob);
    },
    [...source],
  );
  await writeFile(test.info().outputPath('tracking-source.webm'), Buffer.from(source));
  await page.reload();
  await page.getByRole('button', { name: 'Redact PII' }).click();
  await expect(page.locator('#redaction-dialog')).toBeVisible({ timeout: 10_000 });
  await page.locator('#redaction-text-scope').selectOption('forward');
  await page.locator('#redaction-canvas').scrollIntoViewIfNeeded();
  const bounds = await page.locator('#redaction-canvas').boundingBox();
  await page.mouse.move(
    bounds.x + (bounds.width * 70) / 640,
    bounds.y + (bounds.height * 170) / 360,
  );
  await page.mouse.down();
  await page.mouse.move(
    bounds.x + (bounds.width * 350) / 640,
    bounds.y + (bounds.height * 240) / 360,
  );
  await page.mouse.up();
  await page.locator('#redaction-until').fill('1.2');
  await page.locator('#redaction-until').press('Tab');
}

test('mocked local: real local OCR follows text content across changed font size color and location', async ({
  studio,
}, testInfo) => {
  const { page, errors } = studio;
  test.setTimeout(90_000);
  const external = [];
  page.context().on('request', (request) => {
    if (/^https?:/.test(request.url())) external.push(request.url());
  });
  await trackingFixture(page);
  await page.locator('#redaction-read-text').click();
  await expect(page.locator('#redaction-read-text')).toBeEnabled({ timeout: 65_000 });
  const recognized = await page.locator('#redaction-content-text').inputValue();
  expect(recognized, await page.locator('#redaction-status').textContent()).toContain('@test.io');
  // Selection OCR is a proposal, not identity authority: exercise the visible
  // confirmation/correction step. Full-frame matches must still read exact text.
  await page.locator('#redaction-content-text').fill('user42@test.io');
  await writeFile(testInfo.outputPath('selection-ocr.json'), JSON.stringify({ recognized }));
  await expect(page.locator('#redaction-auto')).toBeEnabled();
  await page.evaluate(() => {
    window.scanPreview = [];
    const original = CanvasRenderingContext2D.prototype.strokeRect;
    CanvasRenderingContext2D.prototype.strokeRect = function (x, y, width, height) {
      original.call(this, x, y, width, height);
      if (
        this.canvas.id !== 'redaction-canvas' ||
        !document.getElementById('redaction-auto').disabled
      )
        return;
      const time = parseFloat(document.getElementById('redaction-time').textContent);
      if (window.scanPreview.at(-1)?.time === time) return;
      const pixel = [
        ...this.getImageData(Math.floor(x + width / 2), Math.floor(y + height / 2), 1, 1).data,
      ];
      window.scanPreview.push({ time, x, y, width, height, pixel });
    };
  });
  await page.locator('#redaction-auto').click();
  await expect(page.locator('#redaction-auto')).toBeEnabled({ timeout: 65_000 });
  const trackStatus = await page.locator('#redaction-auto-status').textContent();
  await writeFile(testInfo.outputPath('tracking-status.json'), JSON.stringify({ trackStatus }));
  expect(trackStatus).toContain('Text-content path generated');
  const scanPreview = await page.evaluate(() => window.scanPreview);
  await writeFile(testInfo.outputPath('scan-preview.json'), JSON.stringify(scanPreview, null, 2));
  const early = scanPreview.find((frame) => frame.time <= 0.2);
  const later = scanPreview.find((frame) => frame.time >= 1);
  expect(later, 'the visible preview must advance while OCR is running').toBeTruthy();
  expect(later.x).toBeGreaterThan(early.x + 150);
  expect(later.y).toBeLessThan(early.y - 20);
  expect(Math.max(...later.pixel.slice(0, 3))).toBeLessThan(14);
  await expect(page.locator('#redaction-export')).toBeDisabled();
  await expect(page.locator('#redaction-tracking-feedback')).toContainText('positions found');
  await expect(page.locator('#redaction-tracking-feedback')).toBeInViewport();
  await page.locator('#redaction-replay-track').click();
  await expect
    .poll(() => page.locator('#redaction-source').evaluate((video) => video.currentTime))
    .toBeGreaterThanOrEqual(1.19);
  await expect
    .poll(() => page.locator('#redaction-source').evaluate((video) => video.paused))
    .toBe(true);
  const replay = await page.evaluate(({ x, y, width, height }) => {
    const canvas = document.getElementById('redaction-canvas');
    return {
      time: document.getElementById('redaction-source').currentTime,
      pixel: [
        ...canvas
          .getContext('2d')
          .getImageData(Math.floor(x + width / 2), Math.floor(y + height / 2), 1, 1).data,
      ],
    };
  }, later);
  await writeFile(testInfo.outputPath('replay-preview.json'), JSON.stringify(replay, null, 2));
  expect(Math.max(...replay.pixel.slice(0, 3))).toBeLessThan(14);
  // Replay is not an acknowledgement, and rerunning starts from the playhead.
  await expect(page.locator('#redaction-export')).toBeDisabled();
  await page.locator('#redaction-position').fill('0');
  await page.locator('#redaction-position').press('Tab');
  await page.locator('#redaction-auto-review').click();
  await expect(page.locator('#redaction-export')).toBeEnabled();
  // Even changing back to the same string requires a new run: never silently
  // certify geometry generated for a previous target.
  await page.locator('#redaction-content-text').fill('other@test.io');
  await expect(page.locator('#redaction-export')).toBeDisabled();
  await expect(page.locator('#redaction-auto-review')).toBeDisabled();
  await page.locator('#redaction-content-text').fill('user42@test.io');
  await page.locator('#redaction-auto').click();
  await expect(page.locator('#redaction-auto-review')).toBeEnabled({ timeout: 45_000 });
  await page.locator('#redaction-auto-review').click();
  await page.locator('#redaction-export').click();
  await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 20_000 });
  const result = await page.evaluate(async () => {
    const db = await import('./lib/db.js');
    const row = (await db.listRecordings()).find((row) => row.redaction);
    const blob = await db.recordingBlob(row);
    const video = document.createElement('video');
    video.muted = true;
    const url = URL.createObjectURL(blob);
    video.src = url;
    document.body.append(video);
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const samples = [];
    const sample = () => {
      if (video.currentTime <= 1.15) {
        context.drawImage(video, 0, 0, 640, 360);
        const pixels = context.getImageData(0, 0, 640, 360).data;
        let visibleText = 0;
        const bounds = { left: 640, top: 360, right: -1, bottom: -1, area: 0 };
        let white = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (
            (pixels[i] > 110 && pixels[i + 1] < 70 && pixels[i + 2] < 100) ||
            (pixels[i + 2] > 110 && pixels[i] < 70 && pixels[i + 1] < 130)
          )
            visibleText++;
          if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 35) {
            const x = (i / 4) % 640,
              y = Math.floor(i / 4 / 640);
            bounds.left = Math.min(bounds.left, x);
            bounds.top = Math.min(bounds.top, y);
            bounds.right = Math.max(bounds.right, x);
            bounds.bottom = Math.max(bounds.bottom, y);
            bounds.area++;
          }
          if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 240) white++;
        }
        samples.push({ time: video.currentTime, visibleText, bounds, white });
      }
      if (!video.ended) video.requestVideoFrameCallback(sample);
    };
    video.requestVideoFrameCallback(sample);
    const ended = new Promise((resolve) => {
      video.onended = resolve;
    });
    await video.play();
    await ended;
    video.remove();
    URL.revokeObjectURL(url);
    return {
      mask: row.redaction.masks[0],
      samples,
      bytes: [...new Uint8Array(await blob.arrayBuffer())],
    };
  });
  await writeFile(testInfo.outputPath('auto-tracked.mp4'), Buffer.from(result.bytes));
  await writeFile(
    testInfo.outputPath('auto-track-proof.json'),
    JSON.stringify({ mask: result.mask, samples: result.samples }, null, 2),
  );
  expect(result.mask.keyframes.length).toBeGreaterThan(4);
  expect(result.mask.keyframes.at(-1).y).toBeLessThan(result.mask.keyframes[0].y - 0.03);
  expect(result.mask.keyframes.at(-1).x).toBeGreaterThan(result.mask.keyframes[0].x + 0.3);
  expect(result.mask.keyframes.at(-1).width).toBeLessThan(result.mask.keyframes[0].width);
  expect(result.mask.tracking.method).toBe('text-ocr');
  expect(JSON.stringify(result.mask)).not.toContain('user42');
  expect(result.mask.tracking.reviewed).toBe(true);
  expect(result.samples.length).toBeGreaterThan(2);
  for (const sample of result.samples) expect(sample.visibleText).toBe(0);
  // An all-black or frozen export can hide text too. Measure the actual encoded
  // mask moving, and verify the old location is released after the scene change.
  const earlyOutput = result.samples.find((sample) => sample.time > 0.1 && sample.time < 0.4);
  const lateOutput = result.samples.find((sample) => sample.time > 0.9);
  expect(earlyOutput).toBeTruthy();
  expect(lateOutput).toBeTruthy();
  expect(lateOutput.bounds.left).toBeGreaterThan(earlyOutput.bounds.left + 200);
  expect(lateOutput.bounds.top).toBeLessThan(earlyOutput.bounds.top - 100);
  expect(lateOutput.bounds.area).toBeGreaterThan(1000);
  expect(lateOutput.white).toBeGreaterThan(640 * 360 * 0.8);
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('mocked local: lost text ends the box in preview and MP4 after required review', async ({
  studio,
}, testInfo) => {
  const { page, errors } = studio;
  test.setTimeout(90_000);
  await trackingFixture(page, true);
  await page.locator('#redaction-content-text').fill('user42@test.io');
  await page.locator('#redaction-auto').click();
  await expect(page.locator('#redaction-auto-status')).toContainText('Box ends at', {
    timeout: 45_000,
  });
  await expect(page.locator('#redaction-until')).toHaveValue('0.8');
  await expect(page.locator('#redaction-boxes')).toContainText('Box 1: 0.00s – 0.80s');
  await expect(page.locator('#redaction-selected-range')).toHaveText(
    'Box 1: 0.00s – 0.80s · INACTIVE here',
  );
  await page.locator('#redaction-position').fill('1');
  await page.locator('#redaction-position').press('Tab');
  await expect
    .poll(() =>
      page
        .locator('#redaction-canvas')
        .evaluate((canvas) =>
          [...canvas.getContext('2d').getImageData(180, 190, 1, 1).data].slice(0, 3),
        ),
    )
    .toEqual([255, 255, 255]);
  await page.locator('#redaction-position').fill('0.4');
  await page.locator('#redaction-position').press('Tab');
  await expect
    .poll(() =>
      page
        .locator('#redaction-canvas')
        .evaluate((canvas) =>
          Math.max(...[...canvas.getContext('2d').getImageData(180, 190, 1, 1).data].slice(0, 3)),
        ),
    )
    .toBeLessThan(14);
  await expect(page.locator('#redaction-export')).toBeDisabled();
  await page.locator('#redaction-auto-review').click();
  await expect(page.locator('#redaction-export')).toBeEnabled();
  await page.locator('#redaction-export').click();
  await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 25_000 });
  const proof = await page.evaluate(async () => {
    const db = await import('./lib/db.js');
    const recording = (await db.listRecordings()).find((item) => item.redaction);
    const blob = await db.recordingBlob(recording);
    const video = document.createElement('video');
    const url = URL.createObjectURL(blob);
    const loaded = new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = reject;
    });
    video.src = url;
    await loaded;
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    const pixels = [];
    for (const time of [0.4, 1]) {
      const sought = new Promise((resolve) => {
        video.onseeked = resolve;
      });
      video.currentTime = time;
      await sought;
      ctx.drawImage(video, 0, 0);
      pixels.push([...ctx.getImageData(180, 190, 1, 1).data].slice(0, 3));
    }
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    return {
      masks: recording.redaction.masks,
      pixels,
      bytes: [...new Uint8Array(await blob.arrayBuffer())],
    };
  });
  await writeFile(testInfo.outputPath('disappearing-box.mp4'), Buffer.from(proof.bytes));
  const { bytes, ...evidence } = proof;
  await writeFile(testInfo.outputPath('box-timing-proof.json'), JSON.stringify(evidence, null, 2));
  expect(Buffer.from(bytes).toString('ascii', 4, 8)).toBe('ftyp');
  expect(proof.masks[0].end).toBe(0.8);
  expect(proof.masks[0].endExclusive).toBe(true);
  expect(Math.max(...proof.pixels[0])).toBeLessThan(14);
  expect(Math.min(...proof.pixels[1])).toBeGreaterThan(240);
  expect(errors).toEqual([]);
});

test('mocked local: missing first OCR match visibly explains the unchanged box', async ({
  studio,
}) => {
  const { page, errors } = studio;
  await trackingFixture(page);
  await page.locator('#redaction-content-text').fill('not-present@test.io');
  await page.locator('#redaction-auto').click();
  await expect(page.locator('#redaction-auto')).toBeEnabled({ timeout: 65_000 });
  await expect(page.locator('#redaction-tracking-feedback')).toContainText('No motion generated');
  await expect(page.locator('#redaction-tracking-feedback')).toBeInViewport();
  await expect(page.locator('#redaction-track')).toContainText('1 position(s)');
  await expect(page.locator('#redaction-replay-track')).toBeDisabled();
  await expect(page.locator('#redaction-export')).toBeDisabled();
  await expect(page.locator('#redaction-auto-review')).toBeDisabled();
  // Calling the handler directly cannot acknowledge a missing path either.
  await page.locator('#redaction-auto-review').dispatchEvent('click');
  await expect(page.locator('#redaction-export')).toBeDisabled();
  await expect(page.locator('#redaction-tracking-feedback')).toContainText('retry');
  await page.locator('#redaction-auto-undo').click();
  await expect(page.locator('#redaction-export')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('mocked local: cancelling live OCR preview leaves the original box and playhead unchanged', async ({
  studio,
}) => {
  const { page, errors } = studio;
  await trackingFixture(page);
  // Make the canvas conversion race deterministic: cancellation must not allow
  // Tesseract to post a pending image to an already-terminated worker.
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
      original.call(this, (blob) => setTimeout(() => callback(blob), 250), ...args);
    };
  });
  await page.locator('#redaction-content-text').fill('user42@test.io');
  await page.locator('#redaction-auto').click();
  await expect(page.locator('#redaction-tracking-feedback')).toContainText('positions found', {
    timeout: 65_000,
  });
  await page.locator('#redaction-cancel').click();
  await page.waitForTimeout(500);
  await expect(page.locator('#redaction-auto')).toBeEnabled();
  await expect(page.locator('#redaction-tracking-feedback')).toContainText('Tracking cancelled');
  await expect(page.locator('#redaction-time')).toHaveText('0.00s');
  await expect(page.locator('#redaction-track')).toContainText('1 position(s)');
  await expect(page.locator('#redaction-replay-track')).toBeDisabled();
  await expect(page.locator('#redaction-export')).toBeEnabled();
  expect(errors).toEqual([]);
});

async function record(page, title = 'Team walkthrough') {
  await page.locator('#recording-title').fill(title);
  await page.locator('#start').click();
  await expect(page.locator('#capture-status')).toHaveText('RECORDING');
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const db = await import('./lib/db.js');
          const row = (await db.listRecordings()).find((item) => item.state === 'recording');
          return row ? (await db.recordingBlob(row)).size : 0;
        }),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0);
  // Keep enough decoded duration to check timed masks and audio playback.
  await page.waitForTimeout(1800);
  await page.locator('#stop').click();
  await expect(page.locator('.recording-card')).toHaveCount(1);
  await expect(page.locator('#start')).toBeEnabled();
}

test('mocked local: records, pauses, previews, persists, downloads and deletes', async ({
  studio,
}, testInfo) => {
  const { page, errors } = studio;
  await page.locator('#recording-title').fill('Demo <safe>');
  await page.locator('#start').click();
  await expect(page.locator('#capture-status')).toHaveText('RECORDING');
  await page.waitForTimeout(1200);
  await page.locator('#pause').click();
  await expect(page.locator('#capture-status')).toHaveText('PAUSED');
  const paused = await page.locator('#timer').textContent();
  await page.waitForTimeout(1200);
  await expect(page.locator('#timer')).toHaveText(paused);
  await page.locator('#pause').click();
  await page.waitForTimeout(1100);
  await page.locator('#stop').click();
  await expect(page.locator('.recording-card')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator('.recording-card h3')).toHaveText('Demo <safe>');
  expect(
    await page.evaluate(() =>
      window.testStreams.every((stream) =>
        stream.getTracks().every((track) => track.readyState === 'ended'),
      ),
    ),
  ).toBe(true);
  await page.getByRole('button', { name: 'Preview Demo <safe>' }).click();
  await expect(page.locator('#player-dialog')).toBeVisible();
  await expect
    .poll(() => page.locator('#player').evaluate((video) => video.readyState))
    .toBeGreaterThanOrEqual(2);
  await page.locator('#player-close').click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toMatch(/\.mp4$/);
  const downloadPath = testInfo.outputPath('mock-screen-recording.mp4');
  await download.saveAs(downloadPath);
  expect((await readFile(downloadPath)).toString('ascii', 4, 8)).toBe('ftyp');
  await page.reload();
  await expect(page.locator('.recording-card h3')).toHaveText('Demo <safe>');
  await page.getByRole('button', { name: 'Delete local' }).click();
  await expect(page.locator('.recording-card')).toHaveCount(0);
  expect(
    await page.evaluate(async () => (await (await import('./lib/db.js')).listRecordings()).length),
  ).toBe(0);
  expect(errors).toEqual([]);
});

test('mocked local: capture cancellation and microphone denial release devices', async ({
  studio,
}) => {
  const { page, errors } = studio;
  await page.evaluate(() => {
    window.denyCapture = true;
  });
  await page.locator('#start').click();
  await expect(page.locator('#notice')).toContainText('permission was declined');
  await expect(page.locator('#start')).toBeEnabled();
  await page.evaluate(() => {
    window.denyCapture = false;
    window.denyMic = true;
  });
  await page.locator('#start').click();
  await expect(page.locator('#start')).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.testStreams.every((stream) =>
        stream.getTracks().every((track) => track.readyState === 'ended'),
      ),
    ),
  ).toBe(true);
  await expect(page.locator('.recording-card')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('mocked local: failed upload retains video, retry sends bytes and stores CDN link', async ({
  studio,
}) => {
  const { page, context, errors } = studio;
  const token = 'test-only-upload-token-0123456789abcdef';
  await page.evaluate(async (token) => {
    await chrome.storage.local.set({ settings: { apiUrl: 'https://upload.example.test', token } });
  }, token);
  await page.reload();
  await record(page);
  await context.route('https://upload.example.test/api/config', (route) =>
    route.fulfill({
      json: { maxUploadBytes: 1024 ** 3 },
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  );
  let attempts = 0;
  let uploadedBytes = 0;
  await context.route('https://upload.example.test/api/recordings/*', async (route) => {
    if (route.request().method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
        },
      });
    attempts++;
    expect(route.request().headers().authorization).toBe(`Bearer ${token}`);
    uploadedBytes = route.request().postDataBuffer().length;
    await route.fulfill({
      status: attempts === 1 ? 502 : 201,
      json:
        attempts === 1
          ? { error: 'Temporary storage failure.' }
          : { url: 'https://cdn.spotlessbinco.com/recordings/videos/mock-test.webm' },
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });
  await page.getByRole('button', { name: 'Upload & share' }).click();
  await expect(page.locator('#notice')).toContainText('local copy has not been deleted');
  await expect(page.locator('.recording-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Upload & share' }).click();
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
  expect(attempts).toBe(2);
  expect(uploadedBytes).toBeGreaterThan(1000);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('mocked local: interrupted recording is recovered and second studio is locked', async ({
  studio,
}) => {
  const { page, context, id } = studio;
  await page.locator('#start').click();
  await expect(page.locator('#capture-status')).toHaveText('RECORDING');
  // Recovery requires a persisted chunk, not just elapsed wall-clock time.
  // MediaRecorder may delay its first chunk under load or in background tabs.
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const db = await import('./lib/db.js');
          const recording = (await db.listRecordings()).find((item) => item.state === 'recording');
          return recording ? (await db.recordingBlob(recording)).size : 0;
        }),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0);
  const second = await context.newPage();
  await second.goto(`chrome-extension://${id}/recorder.html`);
  await expect(second.locator('#notice')).toContainText('already open');
  await expect(second.locator('#start')).toBeDisabled();
  await second.close();
  await page.reload();
  await expect(page.locator('.recording-card')).toHaveCount(1);
  await expect(page.locator('.recording-details')).toContainText('Recovered');
  await expect(page.locator('#start')).toBeEnabled();
});

test('mocked local: settings reject insecure remote upload endpoint and layout fits narrow view', async ({
  studio,
}) => {
  const { page } = studio;
  await page.locator('#settings-open').click();
  await page.locator('#api-url').fill('http://192.168.50.223:8787');
  await page.locator('#api-token').fill('test-only-upload-token-0123456789abcdef');
  await page.getByRole('button', { name: 'Save connection' }).click();
  await expect(page.locator('#settings-message')).toContainText('Use HTTPS');
  await page.locator('#settings-close').click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('mocked local: redaction burns black pixels into exported upload and removes audio', async ({
  studio,
}, testInfo) => {
  const { page, context, errors } = studio;
  await page.evaluate(() =>
    chrome.storage.local.set({
      settings: {
        apiUrl: 'https://upload.example.test',
        token: 'test-only-upload-token-0123456789abcdef',
      },
    }),
  );
  await page.reload();
  await record(page, 'PII fixture');
  await page.getByRole('button', { name: 'Redact PII', exact: true }).click();
  await expect(page.locator('#redaction-dialog')).toBeVisible();
  await expect(page.locator('#redaction-mute')).toBeChecked();
  const bounds = await page.locator('#redaction-canvas').boundingBox();
  await page.mouse.move(bounds.x + bounds.width * 0.02, bounds.y + bounds.height * 0.35);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.8, bounds.y + bounds.height * 0.65, {
    steps: 8,
  });
  await page.mouse.up();
  await expect(page.locator('#redaction-count')).toContainText('1 solid box');
  await expect
    .poll(() =>
      page
        .locator('#redaction-canvas')
        .evaluate((canvas) => canvas.getContext('2d').getImageData(20, 132, 1, 1).data[0]),
    )
    .toBeGreaterThan(200);
  await page.locator('#redaction-name').fill('Safe fixture');
  await page.locator('#redaction-export').click();
  await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 25_000 });
  await expect(page.locator('.recording-card')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Original sharing disabled' })).toBeDisabled();
  await expect(page.locator('#review-approve')).toBeEnabled();
  const proof = await page.evaluate(async () => {
    const db = await import('./lib/db.js');
    const recordings = await db.listRecordings();
    const edited = recordings.find((item) => item.redaction);
    const source = recordings.find((item) => !item.redaction);
    const blob = await db.recordingBlob(edited);
    const sourceBlob = await db.recordingBlob(source);
    const inspect = async (input, pixels) => {
      const video = document.createElement('video');
      video.muted = true;
      video.style.cssText = 'width:640px;height:360px';
      document.body.append(video);
      const url = URL.createObjectURL(input);
      video.src = url;
      await new Promise((resolve, reject) => {
        video.onloadeddata = resolve;
        video.onerror = reject;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const samples = [];
      const frame = () => {
        ctx.drawImage(video, 0, 0);
        samples.push({
          inside: [...ctx.getImageData(150, 170, 1, 1).data],
          guide: [...ctx.getImageData(20, 132, 1, 1).data],
          outside: [...ctx.getImageData(550, 300, 1, 1).data],
          time: video.currentTime,
        });
        if (!video.ended) video.requestVideoFrameCallback(frame);
      };
      if (pixels) video.requestVideoFrameCallback(frame);
      const ended = new Promise((resolve) => {
        video.onended = resolve;
      });
      await video.play();
      const capture = video.captureStream();
      const audioTracks = capture.getAudioTracks().length;
      await ended;
      capture.getTracks().forEach((track) => track.stop());
      video.remove();
      URL.revokeObjectURL(url);
      return { audioTracks, samples };
    };
    return {
      originalId: source.id,
      editedId: edited.id,
      supersededBy: source.supersededBy,
      reviewed: edited.reviewed,
      edited: await inspect(blob, true),
      original: await inspect(sourceBlob, false),
      bytes: [...new Uint8Array(await blob.arrayBuffer())],
    };
  });
  expect(proof.reviewed).toBe(false);
  expect(proof.supersededBy).toBe(proof.editedId);
  expect(proof.original.audioTracks).toBe(1);
  expect(proof.edited.audioTracks).toBe(0);
  // Callback count depends on browser scheduling, not just encoded frame count.
  expect(proof.edited.samples.length).toBeGreaterThan(2);
  expect(proof.edited.samples.at(-1).time - proof.edited.samples[0].time).toBeGreaterThan(0.5);
  for (const sample of proof.edited.samples) {
    expect(Math.max(...sample.inside.slice(0, 3))).toBeLessThan(14);
    expect(Math.max(...sample.guide.slice(0, 3))).toBeLessThan(14);
    expect(sample.outside[1]).toBeGreaterThan(40);
  }
  expect(Buffer.from(proof.bytes).toString('ascii', 4, 8)).toBe('ftyp');
  await writeFile(testInfo.outputPath('redacted-silent.mp4'), Buffer.from(proof.bytes));
  const { bytes: omitted, ...pixelProof } = proof;
  await writeFile(
    testInfo.outputPath('pixel-audio-proof.json'),
    JSON.stringify(pixelProof, null, 2),
  );
  await page.locator('#review-approve').click();
  const card = page
    .locator('.recording-card')
    .filter({ has: page.getByRole('heading', { name: 'Safe fixture', exact: true }) });
  await expect(card).toContainText('Reviewed redacted copy');
  let uploaded;
  await context.route('https://upload.example.test/**', async (route) => {
    if (route.request().method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        },
      });
    if (route.request().url().endsWith('/api/config'))
      return route.fulfill({
        json: { maxUploadBytes: 1024 ** 3 },
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    uploaded = route.request().postDataBuffer();
    expect(route.request().url()).toContain(proof.editedId);
    expect(route.request().headers()['content-type']).toBe('video/mp4');
    await route.fulfill({
      status: 201,
      json: { url: `https://cdn.example.test/${proof.editedId}.mp4` },
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });
  await card.getByRole('button', { name: 'Upload & share' }).click();
  await expect(card.getByRole('button', { name: 'Copy link' })).toBeVisible();
  expect(uploaded).toEqual(Buffer.from(proof.bytes));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Original sharing disabled' })).toBeDisabled();
  expect(errors).toEqual([]);
});

test('mocked local: cancelling a redaction export publishes no partial video', async ({
  studio,
}) => {
  const { page, errors } = studio;
  await record(page);
  await page.getByRole('button', { name: 'Redact PII' }).click();
  await page.locator('#redaction-cover').click();
  await page.locator('#redaction-export').click();
  await page.locator('#redaction-cancel').click();
  await expect(page.locator('#redaction-status')).toContainText('Export cancelled');
  await page.locator('#redaction-close').click();
  await expect(page.locator('.recording-card')).toHaveCount(1);
  const rows = await page.evaluate(async () => (await import('./lib/db.js')).listRecordings());
  expect(rows).toHaveLength(1);
  expect(rows[0].supersededBy).toBeUndefined();
  expect(errors).toEqual([]);
});

test('mocked local: redaction can retain audio and partial exports are discarded on reload', async ({
  studio,
}, testInfo) => {
  const { page } = studio;
  await record(page);
  await page.getByRole('button', { name: 'Redact PII' }).click();
  await page.locator('#redaction-cover').click();
  await page.locator('#redaction-mute').uncheck();
  await page.evaluate(() => {
    // Simulate a held video frame while audio/timeline continue: no newly
    // presented frames reach the callback during export.
    HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0;
    HTMLVideoElement.prototype.cancelVideoFrameCallback = () => {};
  });
  await page.locator('#redaction-export').click();
  await expect(page.locator('#review-dialog')).toBeVisible({ timeout: 25_000 });
  await expect(page.locator('#review-approve')).toBeEnabled();
  const result = await page.evaluate(async () => {
    const db = await import('./lib/db.js');
    const row = (await db.listRecordings()).find((item) => item.redaction);
    const blob = await db.recordingBlob(row);
    const player = document.getElementById('review-player');
    player.muted = true;
    await player.play();
    const stream = player.captureStream();
    const tracks = stream.getAudioTracks().length;
    stream.getTracks().forEach((track) => track.stop());
    player.pause();
    await db.saveRecording({ id: 'partial-export-fixture', state: 'processing' });
    await db.saveChunk('partial-export-fixture', 0, blob);
    return { tracks, bytes: [...new Uint8Array(await blob.arrayBuffer())] };
  });
  expect(result.tracks).toBe(1);
  await writeFile(testInfo.outputPath('redacted-with-audio.mp4'), Buffer.from(result.bytes));
  await page.reload();
  await expect(page.locator('#start')).toBeEnabled();
  const rows = await page.evaluate(async () => (await import('./lib/db.js')).listRecordings());
  expect(rows.some((row) => row.id === 'partial-export-fixture')).toBe(false);
});

test('mocked local: floating panel stays on webpage and controls the separate recorder', async ({
  studio,
}) => {
  const { page, context, worker, errors } = studio;
  await context.route('https://panel.example.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Panel fixture</title><main style="height:3000px">A test page</main>',
    }),
  );
  const target = await context.newPage();
  await target.goto('https://panel.example.test/');
  const tabId = await worker.evaluate(async () => {
    const tab = (await chrome.tabs.query({})).find((tab) =>
      tab.url?.startsWith('https://panel.example.test'),
    );
    chrome.desktopCapture.chooseDesktopMedia = (sources, callback) => {
      setTimeout(() => callback('mock-desktop-stream', { canRequestAudioTrack: false }), 0);
      return 1;
    };
    await globalThis.testOpenPanel(tab);
    return tab.id;
  });
  const panel = target.locator('[data-spotless-capture]');
  await expect(panel.getByRole('dialog', { name: 'Local Screen Recorder' })).toBeVisible();
  await panel.getByRole('textbox', { name: 'Recording name' }).fill('From floating panel');
  await panel.getByRole('checkbox', { name: 'Microphone', exact: true }).uncheck();
  await target.evaluate(() => scrollTo(0, 900));
  expect(await panel.evaluate((element) => getComputedStyle(element).position)).toBe('fixed');
  await panel.getByRole('button', { name: 'Start recording' }).click();
  await expect(page.locator('#capture-status')).toHaveText('RECORDING');
  await expect(panel.locator('.status')).toHaveText('● RECORDING');
  expect(
    await page.evaluate(() => window.testDesktopConstraints.video.mandatory.chromeMediaSourceId),
  ).toBe('mock-desktop-stream');
  await page.waitForTimeout(1300);
  await panel.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.locator('#capture-status')).toHaveText('PAUSED');
  await panel.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(page.locator('#capture-status')).toHaveText('RECORDING');
  await panel.getByRole('button', { name: 'Stop & save' }).click();
  await expect(
    page.getByRole('heading', { name: 'From floating panel', exact: true }),
  ).toBeVisible();
  await expect(panel.locator('.status')).toHaveText('READY WHEN YOU ARE');
  await panel.getByRole('button', { name: 'Hide recording panel' }).click();
  await expect(panel).toBeHidden();
  await worker.evaluate(async (id) => globalThis.testOpenPanel({ id }), tabId);
  await expect(panel).toBeVisible();
  await expect(target.locator('[data-spotless-capture]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('mocked local: floating panel falls back to workspace on browser-protected pages', async ({
  studio,
}) => {
  const { worker, id } = studio;
  const activeUrl = await worker.evaluate(async () => {
    const tab = await chrome.tabs.create({ url: 'chrome://version', active: true });
    await globalThis.testOpenPanel(tab);
    return (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].url;
  });
  expect(activeUrl).toBe(`chrome-extension://${id}/recorder.html`);
});

test('mocked local: redaction decoding failures leave original data and sharing state intact', async ({
  studio,
}) => {
  const { page } = studio;
  await record(page);
  await page.getByRole('button', { name: 'Redact PII' }).click();
  await page.locator('#redaction-cover').click();
  await page.evaluate(() => {
    window.VideoEncoder = undefined;
  });
  await page.locator('#redaction-export').click();
  await expect(page.locator('#redaction-status')).toContainText('Export failed');
  const rows = await page.evaluate(async () => (await import('./lib/db.js')).listRecordings());
  expect(rows).toHaveLength(1);
  expect(rows[0].supersededBy).toBeUndefined();
});
