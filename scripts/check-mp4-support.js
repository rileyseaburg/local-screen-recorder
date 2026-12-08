// Local synthetic codec probe. Does not access recordings or the network.
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const browser = await chromium.launch({ channel: 'chromium', headless: true });
try {
  const page = await browser.newPage();
  const evidence = await page.evaluate(async () => {
    const results = [];
    for (const mimeType of [
      'video/mp4;codecs=avc1.420028',
      'video/mp4;codecs=avc1.420028,mp4a.40.2',
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    ]) {
      const supported = MediaRecorder.isTypeSupported(mimeType);
      if (!supported) {
        results.push({ mimeType, supported });
        continue;
      }
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      document.body.append(canvas);
      const ctx = canvas.getContext('2d');
      const stream = canvas.captureStream(0);
      const videoTrack = stream.getVideoTracks()[0];
      let audio;
      if (mimeType.includes('mp4a')) {
        audio = new AudioContext();
        const oscillator = audio.createOscillator();
        const dest = audio.createMediaStreamDestination();
        oscillator.connect(dest);
        oscillator.start();
        stream.addTrack(dest.stream.getAudioTracks()[0]);
        await audio.resume();
      }
      const chunks = [];
      const recorder = new MediaRecorder(stream, { mimeType });
      const ended = new Promise((resolve, reject) => {
        recorder.onstop = resolve;
        recorder.onerror = (event) => reject(event.error);
      });
      recorder.ondataavailable = ({ data }) => chunks.push(data);
      const draw = () => {
        ctx.fillStyle = '#28503c';
        ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = '#fff';
        ctx.fillText(String(performance.now()), 20, 40);
        videoTrack.requestFrame();
      };
      draw();
      const timer = setInterval(draw, 33);
      recorder.start(1000);
      await new Promise((resolve) => setTimeout(resolve, 4000));
      recorder.stop();
      await ended;
      clearInterval(timer);
      stream.getTracks().forEach((track) => track.stop());
      await audio?.close();
      canvas.remove();
      const blob = new Blob(chunks, { type: recorder.mimeType });
      results.push({
        mimeType,
        supported,
        actual: recorder.mimeType,
        size: blob.size,
        audioTime: audio?.currentTime,
        bytes: [...new Uint8Array(await blob.arrayBuffer())],
        signature: new TextDecoder().decode((await blob.arrayBuffer()).slice(4, 12)),
      });
    }
    return { browser: navigator.userAgent, results };
  });
  await mkdir('dist/mp4-codec-probe', { recursive: true });
  for (const [index, result] of evidence.results.entries()) {
    if (result.bytes)
      await writeFile(`dist/mp4-codec-probe/probe-${index}.mp4`, Buffer.from(result.bytes));
    delete result.bytes;
  }
  await writeFile('dist/mp4-codec-probe/evidence.json', JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  if (evidence.results.some((result) => !result.size)) process.exitCode = 1;
} finally {
  await browser.close();
}
