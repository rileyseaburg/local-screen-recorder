import { scanTextOccurrences } from './lib/occurrence-scan.js';
const $ = (id) => document.getElementById(id);

// Invoked by the editor's public button; commits no partial masks on errors/cancel.
export async function findAll({ replaceIndex } = {}) {
  if (this.busy) return;
  const target = $('redaction-find-text').value.trim();
  if (!target) return;
  this.video.pause();
  this.busy = true;
  this.onBusy(true);
  this.controller = new AbortController();
  this.dialog.querySelectorAll('input, button, select').forEach((node) => {
    node.disabled = true;
  });
  $('redaction-cancel').hidden = false;
  $('redaction-cancel').disabled = false;
  $('redaction-cancel').textContent = 'Cancel text search';
  $('redaction-progress').hidden = false;
  $('redaction-progress').value = 0;
  $('redaction-find-status').textContent = 'Searching the whole clip locally…';
  try {
    const result = await scanTextOccurrences({
      blob: this.blob,
      target,
      duration: this.clipDuration,
      signal: this.controller.signal,
      onProgress: ({ progress, done, count, occurrences, phase = 'Searching' }) => {
        $('redaction-progress').value = progress * 100;
        $('redaction-find-status').textContent =
          `${phase} ${done} / ${count} frames · ${occurrences} text occurrences found · ${Math.round(progress * 100)}%`;
      },
    });
    this.controller.signal.throwIfAborted();
    const replace = Number.isInteger(replaceIndex) && !!this.masks[replaceIndex];
    if (this.masks.length - Number(replace) + result.masks.length > 50)
      throw new Error('Too many boxes. Clear existing boxes or use a shorter clip.');
    if (!result.masks.length) throw new Error('No exact text found. No boxes were added.');
    const first = replace ? replaceIndex : this.masks.length;
    for (const mask of result.masks) {
      this.contentTargets.set(mask, target);
    }
    // Replace only after a successful full scan; failure/cancellation keep the draft.
    this.masks.splice(first, Number(replace), ...result.masks);
    this.selected = first;
    this.keyboardBoxSelected = true;
    $('redaction-find-status').textContent =
      `Search finished: ${result.masks.length} timed segments added. Review each segment and its boundaries; missed text is still possible.`;
  } catch (error) {
    $('redaction-find-status').textContent =
      error.name === 'AbortError'
        ? 'Text search cancelled. Existing boxes are unchanged.'
        : `Text search failed: ${error.message} Existing boxes are unchanged.`;
  } finally {
    this.busy = false;
    this.onBusy(false);
    this.dialog.querySelectorAll('input, button, select').forEach((node) => {
      node.disabled = false;
    });
    $('redaction-cancel').hidden = true;
    $('redaction-cancel').textContent = 'Cancel export';
    $('redaction-progress').hidden = true;
    this.refresh();
    this.drawPreview();
  }
}
