import { redactionScope } from './lib/redaction-scope.js';
import { findAll } from './occurrence-editor.js';
const $ = (id) => document.getElementById(id);
const text = (element, value) => {
  if (element.textContent !== value) element.textContent = value;
};

export function redactSelectedText(editor) {
  if (editor.busy) return;
  if ($('redaction-text-scope').value === 'forward') return editor.autoTrack();
  const target = editor.contentTargets.get(editor.masks[editor.selected])?.trim();
  if (!target) return;
  $('redaction-find-text').value = target;
  return findAll.call(editor, { replaceIndex: editor.selected });
}

export function connectScopeControls(editor) {
  const timeline = editor.dialog.querySelector('.redaction-timeline');
  const resize = new ResizeObserver(() => {
    editor.dialog.style.setProperty('--timeline-height', `${timeline.offsetHeight + 24}px`);
  });
  resize.observe(timeline);

  $('redaction-text-scope').addEventListener('change', () => editor.refresh());
  $('redaction-jump-active').addEventListener('click', () => {
    if (editor.busy) return;
    const state = redactionScope(
      editor.masks,
      editor.selected,
      editor.video.currentTime,
      editor.clipDuration,
    );
    if (state.canJump) editor.seekTo(state.jumpTime);
  });
}

export function refreshScopeControls(editor, time) {
  const state = redactionScope(editor.masks, editor.selected, time, editor.clipDuration);
  const status = $('redaction-coverage-status');
  text(
    status,
    editor.busy
      ? 'Processing locally. Preview positions are not an approved redaction result.'
      : state.message,
  );
  status.classList.toggle('error', !editor.busy && state.warning);
  text($('redaction-selected-range'), state.selectedRange);
  const jump = $('redaction-jump-active');
  jump.hidden = !state.canJump || editor.busy;
  jump.disabled = !state.canJump || editor.busy;
  $('redaction-text-scope').disabled = editor.busy;
  text(
    $('redaction-auto'),
    $('redaction-text-scope').value === 'forward'
      ? state.forwardLabel
      : 'Redact this text throughout video',
  );
}
