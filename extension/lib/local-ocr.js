import Tesseract from '../vendor/ocr/tesseract.esm.min.js';

function waitFor(promise, signal, timeout = 60_000) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', aborted);
    };
    const aborted = () => {
      cleanup();
      reject(new DOMException('Text recognition cancelled.', 'AbortError'));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Local OCR timed out. Use a shorter segment or clearer text.'));
    }, timeout);
    signal?.addEventListener('abort', aborted, { once: true });
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      () => {
        cleanup();
        reject(new Error('Local OCR could not read this frame.'));
      },
    );
    if (signal?.aborted) aborted();
  });
}

export async function createLocalOcr(signal) {
  signal?.throwIfAborted();
  let worker;
  let closed = false;
  const close = async () => {
    closed = true;
    await worker?.terminate();
  };
  const base = new URL('../vendor/ocr/', import.meta.url).href;
  const creating = Tesseract.createWorker(
    'eng',
    Tesseract.OEM.LSTM_ONLY,
    {
      workerPath: `${base}worker.min.js`,
      corePath: base.replace(/\/$/, ''),
      langPath: base.replace(/\/$/, ''),
      workerBlobURL: false,
      gzip: true,
      cacheMethod: 'none',
      logger: () => {},
      errorHandler: () => {},
    },
    { load_system_dawg: '0', load_freq_dawg: '0' },
  );
  creating.then(
    async (created) => {
      worker = created;
      if (closed) await worker.terminate();
    },
    () => {},
  );
  try {
    worker = await waitFor(creating, signal);
    return {
      async recognize(canvas, mode = Tesseract.PSM.SPARSE_TEXT) {
        signal?.throwIfAborted();
        await waitFor(
          worker.setParameters({
            tessedit_pageseg_mode: mode,
            user_defined_dpi: '300',
            preserve_interword_spaces: '1',
          }),
          signal,
        );
        // Prepare canvas bytes before entering Tesseract's asynchronous loader.
        // Otherwise cancellation can terminate the worker while that loader is
        // still running, and its eventual postMessage targets a null worker.
        signal?.throwIfAborted();
        const image = await waitFor(
          new Promise((resolve, reject) => {
            canvas.toBlob((blob) => {
              if (blob) resolve(blob.arrayBuffer());
              else reject(new Error('Could not prepare the OCR frame.'));
            });
          }),
          signal,
        );
        signal?.throwIfAborted();
        const result = await waitFor(
          worker.recognize(image, {}, { text: true, blocks: true }),
          signal,
        );
        return result.data;
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
