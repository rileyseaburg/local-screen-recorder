// Match recognized content, not image patches or proximity. Ignore OCR spacing
// and case, but retain punctuation/digits so different emails remain different.
export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\s\u200b-\u200d\ufeff]/gu, '')
    .toLowerCase();
}

function linesOf(node) {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node.words)) return [node.words];
  return ['blocks', 'paragraphs', 'lines'].flatMap((key) =>
    Array.isArray(node[key]) ? node[key].flatMap(linesOf) : [],
  );
}

function bounds(words) {
  const boxes = words.map((word) => word.bbox);
  if (
    boxes.some(
      (box) =>
        !box ||
        ![box.x0, box.y0, box.x1, box.y1].every(Number.isFinite) ||
        box.x1 <= box.x0 ||
        box.y1 <= box.y0,
    )
  )
    return null;
  return {
    x0: Math.min(...boxes.map((box) => box.x0)),
    y0: Math.min(...boxes.map((box) => box.y0)),
    x1: Math.max(...boxes.map((box) => box.x1)),
    y1: Math.max(...boxes.map((box) => box.y1)),
  };
}

export function findTextOccurrences(data, target) {
  const expected = normalizeText(target);
  if (!expected || expected.length > 256)
    throw new Error('Enter between 1 and 256 characters to follow.');
  const matches = [];
  for (const line of linesOf(data)) {
    const words = line.filter((word) => normalizeText(word.text));
    for (let start = 0; start < words.length; start++) {
      let text = '';
      for (let end = start; end < words.length && end < start + 40; end++) {
        text += normalizeText(words[end].text);
        if (text.length > expected.length) break;
        if (text !== expected) continue;
        const selected = words.slice(start, end + 1);
        const bbox = bounds(selected);
        if (!bbox) continue;
        const confidence = Math.min(
          ...selected.map((word) => (Number.isFinite(word.confidence) ? word.confidence : 0)),
        );
        if (
          !matches.some((match) => Object.keys(bbox).every((key) => match.bbox[key] === bbox[key]))
        )
          matches.push({ bbox, confidence });
      }
    }
  }
  return matches;
}

export function locateText(data, target, width, height, minimumConfidence = 60) {
  const matches = findTextOccurrences(data, target);
  if (!matches.length)
    return {
      accepted: false,
      failure: 'missing',
      reason: 'The exact text was not recognized in this frame.',
    };
  if (matches.length !== 1)
    return {
      accepted: false,
      failure: 'ambiguous',
      reason: 'The same text appears more than once; choose a manual segment instead of guessing.',
    };
  const match = matches[0];
  if (match.confidence < minimumConfidence)
    return {
      accepted: false,
      failure: 'confidence',
      reason: 'Text recognition confidence is too low in this frame.',
    };
  const { x0, y0, x1, y1 } = match.bbox;
  if (width <= 0 || height <= 0 || x0 < 0 || y0 < 0 || x1 > width || y1 > height)
    return { accepted: false, failure: 'bounds', reason: 'Recognized text bounds are invalid.' };
  // Extra outward padding covers anti-aliased glyph edges; export adds its own
  // rounding margin. Bounds resize with the recognized words, not the old box.
  const pad = Math.max(4, Math.ceil((y1 - y0) * 0.15));
  const left = Math.max(0, x0 - pad),
    top = Math.max(0, y0 - pad);
  return {
    accepted: true,
    confidence: match.confidence,
    box: {
      x: left / width,
      y: top / height,
      width: (Math.min(width, x1 + pad) - left) / width,
      height: (Math.min(height, y1 + pad) - top) / height,
    },
  };
}

// Retry OCR resolution, never fuzzy identity or pixel similarity. Do not erase
// an observed ambiguity or invalid bounds by choosing a more convenient pass.
export async function recognizeTextAtScales({ target, scales, recognize, signal }) {
  let last;
  for (const scale of scales) {
    signal?.throwIfAborted();
    last = await recognize(scale);
    signal?.throwIfAborted();
    const match = locateText(last.data, target, last.width, last.height);
    if (match.accepted || match.failure === 'ambiguous' || match.failure === 'bounds') return last;
  }
  if (!last) throw new Error('No OCR resolution was available.');
  return last;
}

export async function trackRecognizedText({
  target,
  start,
  end,
  recognizeFrame,
  signal,
  onProgress = () => {},
  interval = 0.2,
}) {
  if (!normalizeText(target) || normalizeText(target).length > 256)
    throw new Error('Enter the exact text to follow.');
  if (![start, end, interval].every(Number.isFinite) || start < 0 || end <= start || interval <= 0)
    throw new Error('Choose a valid text-tracking time range.');
  const count = Math.ceil((end - start) / interval);
  if (count > 1500) throw new Error('Track a shorter segment (at most five minutes per OCR pass).');
  const keyframes = [];
  let minimumScore = 1;
  for (let i = 0; i <= count; i++) {
    signal?.throwIfAborted();
    const time = Math.min(end, start + i * interval);
    const { data, width, height } = await recognizeFrame(time);
    signal?.throwIfAborted();
    const match = locateText(data, target, width, height);
    if (!match.accepted)
      return {
        status: 'lost',
        method: 'text-ocr',
        lostAt: time,
        reason: match.reason,
        failure: match.failure,
        keyframes,
        minimumScore,
      };
    minimumScore = Math.min(minimumScore, match.confidence / 100);
    keyframes.push({ time, ...match.box });
    await onProgress((i + 1) / (count + 1), { ...keyframes.at(-1) });
    signal?.throwIfAborted();
  }
  return { status: 'complete', method: 'text-ocr', keyframes, minimumScore };
}
