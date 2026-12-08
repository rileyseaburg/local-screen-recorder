// Local adaptive contrast makes faint light-on-dark UI text readable to OCR.
// It does not identify content: exact recognized text is still required.
export function enhanceText(image) {
  const { width, height, data } = image;
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  const gray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const i = y * width + x,
        p = i * 4;
      gray[i] = Math.round(data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114);
      row += gray[i];
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - 16),
        x1 = Math.min(width, x + 17);
      const y0 = Math.max(0, y - 16),
        y1 = Math.min(height, y + 17);
      const mean =
        (sum[y1 * stride + x1] -
          sum[y0 * stride + x1] -
          sum[y1 * stride + x0] +
          sum[y0 * stride + x0]) /
        ((x1 - x0) * (y1 - y0));
      const i = y * width + x,
        p = i * 4;
      const ink = mean < 128 ? gray[i] > mean + 9 : gray[i] < mean - 9;
      data[p] = data[p + 1] = data[p + 2] = ink ? 0 : 255;
    }
  }
  return image;
}
