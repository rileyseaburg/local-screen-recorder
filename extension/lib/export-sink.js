// Fragmented MP4 must arrive monotonically; never publish reordered/oversize data.
export function createExportSink(StreamTarget, onChunk, signal) {
  let bytes = 0;
  const target = new StreamTarget(
    new WritableStream({
      async write({ data, position }) {
        signal?.throwIfAborted();
        if (position !== bytes)
          throw new Error('Encoder produced nonsequential output. No copy was published.');
        bytes += data.byteLength;
        if (bytes > 1024 ** 3) throw new Error('Redacted copy exceeds the 1 GB limit.');
        await onChunk(new Blob([data], { type: 'video/mp4' }));
      },
    }),
  );
  return {
    target,
    get size() {
      return bytes;
    },
  };
}
