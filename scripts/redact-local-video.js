// Explicit local-file workflow. No personal browser profile, uploads, or OCR text logs.
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';

const [mode, inputArgument, outputArgument, target, stepArgument = '1'] = process.argv.slice(2);
if (
  !['scan', 'preview', 'render', 'verify'].includes(mode) ||
  !inputArgument ||
  !outputArgument ||
  !target
) {
  throw new Error(
    'Usage: node scripts/redact-local-video.js scan|preview|render|verify INPUT OUTPUT_DIR TARGET [STEP]',
  );
}
const input = resolve(inputArgument);
const output = resolve(outputArgument);
const step = Number(stepArgument);
const workers = Number(process.env.OCR_WORKERS || 4);
const scanScale = Number(process.env.OCR_SCALE || 1.5);
const scanStart = Number(process.env.SCAN_START || 0);
const scanEnd = Number(process.env.SCAN_END || Infinity);
if (!Number.isFinite(step) || step < 0.05) throw new Error('Invalid scan interval.');
if (!Number.isInteger(workers) || workers < 1 || workers > 8)
  throw new Error('Invalid worker count.');
if (!Number.isFinite(scanScale) || scanScale < 1 || scanScale > 3)
  throw new Error('Invalid OCR scale.');
if (!Number.isFinite(scanStart) || scanStart < 0 || scanEnd <= scanStart)
  throw new Error('Invalid scan range.');
await mkdir(output, { recursive: true });
const bytes = await readFile(input);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const extension = resolve('extension');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
try {
  await context.route(/^https?:\/\//, (route) => route.abort());
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const page = await context.newPage();
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/recorder.html`);
  await page.evaluate(() => {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.id = 'local-video-input';
    document.body.append(picker);
  });
  await page.locator('#local-video-input').setInputFiles(input);
  if (mode === 'scan') {
    const combined = new Map();
    let saveQueue = Promise.resolve();
    await Promise.all(
      Array.from({ length: workers }, async (_, workerIndex) => {
        const scanPage = workerIndex === 0 ? page : await context.newPage();
        if (workerIndex !== 0) {
          await scanPage.goto(page.url());
          await scanPage.evaluate(() => {
            const picker = document.createElement('input');
            picker.type = 'file';
            picker.id = 'local-video-input';
            document.body.append(picker);
          });
          await scanPage.locator('#local-video-input').setInputFiles(input);
        }
        const saveScan = (result) => {
          for (const sample of result.samples) combined.set(sample.time, sample);
          const samples = [...combined.values()].sort((a, b) => a.time - b.time);
          const snapshot = {
            sha256,
            step,
            scanScale,
            scanStart,
            scanEnd: Math.min(scanEnd, result.duration),
            ...result,
            samples,
          };
          saveQueue = saveQueue.then(async () => {
            await writeFile(join(output, 'scan.json'), JSON.stringify(snapshot, null, 2));
            console.log(
              `Scanned ${samples.length} frames; matching frames: ${samples.filter((sample) => sample.matches.length).length}`,
            );
          });
          return saveQueue;
        };
        scanPage.on('console', (message) => {
          if (message.text().startsWith('LOCAL_SCAN_PROGRESS')) console.log(message.text());
        });
        const result = await scanPage.evaluate(
          async ({ target, step, workers, workerIndex, scanScale, scanStart, scanEnd }) => {
            const { createLocalOcr } = await import('./lib/local-ocr.js');
            const { findTextOccurrences } = await import('./lib/text-matching.js');
            const { mediaEvent } = await import('./lib/redaction.js');
            const video = document.createElement('video');
            video.muted = true;
            video.preload = 'auto';
            document.body.append(video);
            const url = URL.createObjectURL(document.getElementById('local-video-input').files[0]);
            const loaded = mediaEvent(video, 'loadeddata');
            video.src = url;
            await loaded;
            if (!Number.isFinite(video.duration)) {
              const sought = mediaEvent(video, 'seeked');
              video.currentTime = 1e9;
              await sought;
            }
            const duration = video.duration;
            if (!Number.isFinite(duration) || duration <= 0)
              throw new Error('Cannot determine duration.');
            const ocr = await createLocalOcr();
            const canvas = document.createElement('canvas');
            const scale = Math.min(scanScale, 3000 / Math.max(video.videoWidth, video.videoHeight));
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            const ctx = canvas.getContext('2d', { alpha: false });
            const samples = [];
            try {
              for (
                let index = workerIndex;
                scanStart + index * step < Math.min(duration, scanEnd);
                index += workers
              ) {
                const time = scanStart + index * step;
                const sought = mediaEvent(video, 'seeked');
                video.currentTime = time;
                await sought;
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const data = await ocr.recognize(canvas);
                const matches = findTextOccurrences(data, target).map(({ bbox, confidence }) => ({
                  confidence,
                  x: bbox.x0 / canvas.width,
                  y: bbox.y0 / canvas.height,
                  width: (bbox.x1 - bbox.x0) / canvas.width,
                  height: (bbox.y1 - bbox.y0) / canvas.height,
                }));
                samples.push({ time, matches });
                if (samples.length % 10 === 0)
                  console.log('LOCAL_SCAN_PROGRESS', workerIndex, samples.length);
              }
              return {
                duration,
                width: video.videoWidth,
                height: video.videoHeight,
                samples,
              };
            } finally {
              await ocr.close();
              video.remove();
              URL.revokeObjectURL(url);
            }
          },
          { target, step, workers, workerIndex, scanScale, scanStart, scanEnd },
        );
        await saveScan(result);
      }),
    );
    await saveQueue;
  } else if (mode === 'preview') {
    const plan = JSON.parse(await readFile(join(output, 'candidate-plan.json'), 'utf8'));
    if (plan.sha256 !== sha256) throw new Error('Plan is for a different source.');
    await mkdir(join(output, 'previews'), { recursive: true });
    const previews = await page.evaluate(
      async ({ plan, step }) => {
        const { mediaEvent, drawMaskedFrame } = await import('./lib/redaction.js');
        const video = document.createElement('video');
        video.muted = true;
        document.body.append(video);
        const url = URL.createObjectURL(document.getElementById('local-video-input').files[0]);
        const loaded = mediaEvent(video, 'loadeddata');
        video.src = url;
        await loaded;
        const canvas = document.createElement('canvas');
        canvas.width = plan.width;
        canvas.height = plan.height;
        const ctx = canvas.getContext('2d', { alpha: false });
        const previews = [];
        const times = new Set();
        for (let time = 0; time < plan.duration; time += step) times.add(time);
        for (const mask of plan.masks) {
          for (const time of [mask.start, mask.start + 0.5, mask.end - 0.5, mask.end]) {
            if (time >= 0 && time < plan.duration) times.add(time);
          }
        }
        for (const time of [...times].sort((a, b) => a - b)) {
          const sought = mediaEvent(video, 'seeked');
          video.currentTime = time;
          await sought;
          drawMaskedFrame(ctx, video, plan.masks, time);
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, 160, 40);
          ctx.fillStyle = '#fff';
          ctx.font = '24px sans-serif';
          ctx.fillText(`${time.toFixed(2)} s`, 8, 28);
          previews.push({ time, data: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] });
        }
        video.remove();
        URL.revokeObjectURL(url);
        return previews;
      },
      { plan, step },
    );
    for (const { time, data } of previews) {
      await writeFile(
        join(output, 'previews', `frame-${time.toFixed(2).padStart(7, '0')}.jpg`),
        Buffer.from(data, 'base64'),
      );
    }
  } else if (mode === 'verify') {
    const { verifyLocalRedaction } = await import('./verify-local-redaction.js');
    const scan = JSON.parse(await readFile(join(output, 'scan.json'), 'utf8'));
    if (scan.sha256 !== sha256) throw new Error('Scan is for a different source.');
    await page.locator('#local-video-input').setInputFiles(join(output, 'redacted.mp4'));
    const result = await verifyLocalRedaction(page, scan);
    result.level = 'static/local';
    result.sourceSha256 = sha256;
    result.outputSha256 = createHash('sha256')
      .update(await readFile(join(output, 'redacted.mp4')))
      .digest('hex');
    result.limitation =
      'Checks detected occurrences, not proof that OCR found every visible occurrence.';
    await writeFile(join(output, 'pixel-verification.json'), JSON.stringify(result, null, 2));
    console.log(
      JSON.stringify({
        occurrences: result.checks.length,
        failures: result.failures.length,
        duration: result.duration,
      }),
    );
    if (
      !result.checks.length ||
      result.failures.length ||
      Math.abs(result.duration - scan.duration) > 1
    )
      process.exitCode = 1;
  } else {
    const plan = JSON.parse(await readFile(join(output, 'reviewed-plan.json'), 'utf8'));
    if (plan.sha256 !== sha256 || plan.reviewed !== true)
      throw new Error('A reviewed plan for this exact input is required.');
    page.on('console', (message) => {
      if (message.text().startsWith('LOCAL_RENDER_PROGRESS')) console.log(message.text());
    });
    const { data, ...result } = await page.evaluate(async (plan) => {
      const { exportRedacted } = await import('./lib/redaction.js');
      const chunks = [];
      let previous = -1;
      const result = await exportRedacted({
        blob: document.getElementById('local-video-input').files[0],
        masks: plan.masks,
        removeAudio: true,
        duration: plan.duration,
        onChunk: (chunk) => chunks.push(chunk),
        onProgress: (progress) => {
          const percent = Math.floor((progress * 100) / 5) * 5;
          if (percent !== previous) {
            previous = percent;
            console.log('LOCAL_RENDER_PROGRESS', percent);
          }
        },
      });
      const blob = new Blob(chunks, { type: result.mimeType });
      const reader = new FileReader();
      const data = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      return { ...result, data };
    }, plan);
    await writeFile(join(output, 'redacted.mp4'), Buffer.from(data, 'base64'), { flag: 'wx' });
    await writeFile(
      join(output, 'render.json'),
      JSON.stringify({ sourceSha256: sha256, ...result, audioRemoved: true }, null, 2),
    );
    console.log(JSON.stringify(result));
  }
} finally {
  await context.close();
}
