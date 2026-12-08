export function overlaps(a, b) {
  const intersection =
    Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return intersection / Math.min(a.width * a.height, b.width * b.height) > 0.4;
}

// Nearby detections propose where to RECOGNIZE, never where to place a mask.
// A missing frame still requires its own exact OCR match. No pixel tracking or
// synthetic positions are substituted for recognition.
export function recoveryRegions(samples, index, width, height) {
  const sample = samples[index];
  const regions = [];
  for (let j = Math.max(0, index - 6); j <= Math.min(samples.length - 1, index + 6); j++) {
    if (j === index || Math.abs(samples[j].time - sample.time) > 3) continue;
    for (const { box } of samples[j].matches) {
      if (sample.matches.some((match) => overlaps(box, match.box))) continue;
      if (regions.some((region) => overlaps(box, region))) continue;
      const px = Math.max(16 / width, box.width * 0.3);
      const py = Math.max(8 / height, box.height * 0.65);
      const x = Math.max(0, box.x - px),
        y = Math.max(0, box.y - py);
      regions.push({
        x,
        y,
        width: Math.min(1, box.x + box.width + px) - x,
        height: Math.min(1, box.y + box.height + py) - y,
      });
    }
  }
  return regions;
}
