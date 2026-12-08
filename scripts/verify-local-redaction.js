// Verify decoded output pixels at every source OCR detection, without logging text.
export async function verifyLocalRedaction(page, scan) {
  return page.evaluate(async (scan) => {
    // Intentionally independent of extension code; also works on about:blank.
    const mediaEvent = (media, event) =>
      new Promise((resolve, reject) => {
        const finish = (error) => {
          clearTimeout(timer);
          media.removeEventListener(event, success);
          media.removeEventListener('error', failure);
          if (error) reject(error);
          else resolve();
        };
        const success = () => finish();
        const failure = () => finish(new Error(`Video decode failed (${media.error?.code})`));
        const timer = setTimeout(() => finish(new Error(`Video ${event} timed out`)), 20_000);
        media.addEventListener(event, success, { once: true });
        media.addEventListener('error', failure, { once: true });
      });
    const video = document.createElement('video');
    video.muted = true;
    document.body.append(video);
    const url = URL.createObjectURL(document.getElementById('local-video-input').files[0]);
    try {
      const loaded = mediaEvent(video, 'loadeddata');
      video.src = url;
      await loaded;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const checks = [];
      for (const sample of scan.samples.filter((sample) => sample.matches.length)) {
        const sought = mediaEvent(video, 'seeked');
        video.currentTime = Math.min(sample.time, video.duration - 0.02);
        await sought;
        ctx.drawImage(video, 0, 0);
        for (const box of sample.matches) {
          const x = Math.ceil(box.x * canvas.width);
          const y = Math.ceil(box.y * canvas.height);
          const width = Math.max(1, Math.floor(box.width * canvas.width));
          const height = Math.max(1, Math.floor(box.height * canvas.height));
          const pixels = ctx.getImageData(x, y, width, height).data;
          let dark = 0;
          for (let index = 0; index < pixels.length; index += 4) {
            if (Math.max(pixels[index], pixels[index + 1], pixels[index + 2]) < 24) dark++;
          }
          checks.push({ time: sample.time, darkFraction: dark / (width * height) });
        }
      }
      return {
        duration: video.duration,
        width: canvas.width,
        height: canvas.height,
        checks,
        failures: checks.filter((check) => check.darkFraction < 0.99),
      };
    } finally {
      video.remove();
      URL.revokeObjectURL(url);
    }
  }, scan);
}
