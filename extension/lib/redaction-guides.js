import { masksAtTime } from './redaction.js';

// Editor-only overlays. The encoder imports no guide renderer, so numbers and
// selection outlines never become part of the downloadable/shared video.
export function drawMaskLabels(
  context,
  masks,
  time,
  { selected = -1, hiddenIndex = -1, draft = null, draftIndex = masks.length } = {},
) {
  const { width, height } = context.canvas;
  const fontSize = Math.max(12, Math.round(width / 80));
  const tagHeight = fontSize + 10;
  context.save();
  context.font = `700 ${fontSize}px system-ui, sans-serif`;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  const label = (box, index) => {
    const text = String(index + 1);
    const tagWidth = Math.max(tagHeight, Math.ceil(context.measureText(text).width) + 12);
    const x = Math.max(0, Math.min(width - tagWidth, Math.floor(box.x * width) + 4));
    const y = Math.max(0, Math.min(height - tagHeight, Math.floor(box.y * height) + 4));
    context.lineWidth = Math.max(1, width / 640);
    context.strokeStyle = index === selected ? '#d6ef9b' : '#b7c5c0';
    context.strokeRect(box.x * width, box.y * height, box.width * width, box.height * height);
    context.fillStyle = index === selected ? '#d6ef9b' : '#eef5f0';
    context.fillRect(x, y, tagWidth, tagHeight);
    context.fillStyle = '#163c2a';
    context.fillText(text, x + 6, y + tagHeight / 2);
  };
  masks.forEach((mask, index) => {
    if (index === hiddenIndex) return;
    for (const box of masksAtTime([mask], time)) label(box, index);
  });
  if (draft) label(draft, draftIndex);
  context.restore();
}
