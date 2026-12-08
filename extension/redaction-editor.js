import { checkEncodedExport } from './lib/export-check.js';
import {
  rectangle,
  drawMaskedFrame,
  exportRedacted,
  mediaEvent,
  maskAtPlayhead,
  masksAtTime,
} from './lib/redaction.js';
import { drawMaskLabels } from './lib/redaction-guides.js';
import { readSelectedText, trackTextContent } from './lib/content-track.js';
import { trackingBlockReason } from './lib/tracking-state.js';
import { findAll } from './occurrence-editor.js';
import {
  connectScopeControls,
  refreshScopeControls,
  redactSelectedText,
} from './scope-controls.js';
import {
  recordingBlob,
  saveRecording,
  saveChunk,
  deleteRecording,
  publishRedacted,
} from './lib/db.js';

const $ = (id) => document.getElementById(id);

export class RedactionEditor {
  constructor({ onSaved, onBusy }) {
    this.onSaved = onSaved;
    this.onBusy = onBusy;
    this.dialog = $('redaction-dialog');
    this.video = $('redaction-source');
    this.canvas = $('redaction-canvas');
    this.context = this.canvas.getContext('2d', { alpha: false });
    this.masks = [];
    this.contentTargets = new WeakMap();
    this.trackUndo = new WeakMap();
    this.selected = -1;
    this.keyboardBoxSelected = false;
    this.updating = false;
    this.busy = false;
    this.dialog.addEventListener('cancel', (event) => {
      if (this.busy) {
        event.preventDefault();
        this.controller?.abort();
      }
    });
    $('redaction-back').addEventListener('click', () => this.stepPreview(-0.5));
    $('redaction-forward').addEventListener('click', () => this.stepPreview(0.5));
    this.dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.keyboardBoxSelected && !this.busy) {
        event.preventDefault();
        event.stopPropagation();
        this.deselectBox();
        return;
      }
      if (
        this.busy ||
        !this.video.paused ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) ||
        event.target.closest('input, textarea, select, [contenteditable="true"]')
      )
        return;
      if (!this.keyboardBoxSelected && !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (this.keyboardBoxSelected) {
        const step = event.shiftKey ? 10 : 1;
        this.nudgeBox(
          event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
          event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
        );
      } else {
        const delta = event.shiftKey ? 0.1 : 0.5;
        this.stepPreview(event.key === 'ArrowLeft' ? -delta : delta);
      }
    });
    $('redaction-deselect').addEventListener('click', () => this.deselectBox());
    this.dialog.addEventListener('close', () => this.dispose());
    $('redaction-close').addEventListener('click', () => this.dialog.close());
    $('redaction-cancel').addEventListener('click', () => this.controller?.abort());
    $('redaction-play').addEventListener('click', () => {
      if (this.video.paused) this.video.play().catch(() => this.status('Preview playback failed.'));
      else this.video.pause();
    });
    this.video.addEventListener('play', () => {
      $('redaction-play').textContent = 'Pause preview';
      this.syncPlayhead();
    });
    this.video.addEventListener('pause', () => {
      this.replayEnd = null;
      $('redaction-play').textContent = 'Play preview';
      this.syncPlayhead();
    });
    for (const event of ['timeupdate', 'seeking', 'seeked', 'ended'])
      this.video.addEventListener(event, () => this.syncPlayhead());
    $('redaction-seek').addEventListener('input', () => {
      this.seekTo(Number($('redaction-seek').value));
    });
    $('redaction-position').addEventListener('change', () => {
      this.seekTo(
        $('redaction-position').value === '' ? NaN : Number($('redaction-position').value),
      );
    });
    $('redaction-position').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        $('redaction-position').blur();
      }
    });
    $('redaction-mute').addEventListener('change', () => {
      this.video.muted = $('redaction-mute').checked;
      this.refresh();
    });
    $('redaction-clear').addEventListener('click', () => {
      this.masks = [];
      this.selected = -1;
      this.keyboardBoxSelected = false;
      this.refresh();
    });
    $('redaction-cover').addEventListener('click', () => {
      this.video.pause();
      const time = this.syncPlayhead();
      this.masks = [maskAtPlayhead({ x: 0, y: 0, width: 1, height: 1 }, time, this.clipDuration)];
      this.selected = 0;
      this.keyboardBoxSelected = true;
      this.status(
        `Full-frame box starts at ${time.toFixed(2)}s. Adjust Show from / Show until if needed.`,
      );
      this.refresh();
    });
    $('redaction-track').addEventListener('change', () => {
      this.selected = Number($('redaction-track').value);
      this.video.pause();
      this.keyboardBoxSelected = true;
      this.updating = false;
      this.refresh();
    });
    $('redaction-new').addEventListener('click', () => {
      this.video.pause();
      this.deselectBox();
      this.updating = false;
      const time = this.syncPlayhead();
      this.status(
        `Drag a new box at ${time.toFixed(2)}s. It will start here, not at the beginning of the clip.`,
      );
    });
    $('redaction-keyframe').addEventListener('click', () => {
      if (this.selected < 0) return;
      this.video.pause();
      this.updating = true;
      this.status(
        `Draw the selected box's position at ${this.video.currentTime.toFixed(2)} seconds. It is temporarily hidden so you can see the target.`,
      );
    });
    $('redaction-find-all').addEventListener('click', () => void findAll.call(this));
    $('redaction-find-text').addEventListener('input', () => this.refresh());
    $('redaction-read-text').addEventListener('click', () => {
      void this.readContent();
    });
    $('redaction-content-text').addEventListener('input', () => {
      const track = this.masks[this.selected];
      if (!track) return;
      this.contentTargets.set(track, $('redaction-content-text').value);
      if (track.tracking) {
        track.tracking.reviewed = false;
        track.tracking.requiresRerun = true;
      }
      this.refresh();
    });
    $('redaction-auto').addEventListener('click', () => {
      void redactSelectedText(this);
    });
    $('redaction-replay-track').addEventListener('click', () => {
      void this.replayTrack();
    });
    $('redaction-auto-review').addEventListener('click', () => {
      const track = this.masks[this.selected];
      if (track?.tracking && !trackingBlockReason(track)) track.tracking.reviewed = true;
      this.refresh();
    });
    $('redaction-auto-undo').addEventListener('click', () => {
      const track = this.masks[this.selected];
      const previous = this.trackUndo.get(track);
      if (previous) this.masks[this.selected] = previous;
      this.refresh();
    });
    for (const id of ['redaction-from', 'redaction-until', 'redaction-motion']) {
      $(id).addEventListener('change', () => {
        const from = Number($('redaction-from').value),
          until = Number($('redaction-until').value);
        if (
          !Number.isFinite(from) ||
          !Number.isFinite(until) ||
          from < 0 ||
          until <= from ||
          until > this.clipDuration + 0.5
        ) {
          this.status('Choose a valid segment: start before end, within this clip.');
          this.refresh();
          return;
        }
        const track = this.selectedTrack();
        if (track) {
          track.start = from;
          track.end = until;
          track.motion = $('redaction-motion').value;
          if (track.tracking) track.tracking.reviewed = false;
        }
        this.refresh();
      });
    }
    $('redaction-export').addEventListener('click', () => {
      void this.export();
    });
    const point = (event) => {
      const bounds = this.canvas.getBoundingClientRect();
      return {
        x: (event.clientX - bounds.left) / bounds.width,
        y: (event.clientY - bounds.top) / bounds.height,
      };
    };
    this.canvas.addEventListener('pointerdown', (event) => {
      if (this.busy || (!this.updating && this.masks.length >= 50) || event.button !== 0) return;
      if (this.video.seeking || this.video.readyState < 2) {
        this.status('Wait for the selected frame to load before placing a box.');
        return;
      }
      this.video.pause();
      this.drawingTime = this.syncPlayhead();
      this.canvas.focus({ preventScroll: true });
      this.start = point(event);
      this.drag = null;
      this.canvas.setPointerCapture(event.pointerId);
    });
    this.canvas.addEventListener('pointermove', (event) => {
      if (this.start) this.drag = rectangle(this.start, point(event));
    });
    this.canvas.addEventListener('pointerup', (event) => {
      if (!this.start) return;
      const box = rectangle(this.start, point(event));
      const clickPoint = this.start;
      const time = this.drawingTime;
      this.start = this.drag = null;
      if (box.width > 0.002 && box.height > 0.002) {
        if (this.updating) {
          const track = this.selectedTrack();
          track.keyframes = track.keyframes.filter((frame) => Math.abs(frame.time - time) > 0.01);
          track.keyframes.push({ time, ...box });
          track.keyframes.sort((a, b) => a.time - b.time);
          track.start = Math.min(track.start, time);
          track.end = Math.max(track.end, time + 0.1);
          if (track.tracking) track.tracking.reviewed = false;
          this.status(
            `Position added at ${time.toFixed(2)}s. Preview between every pair of positions and add corrections where needed.`,
          );
        } else {
          this.masks.push(maskAtPlayhead(box, time, this.clipDuration));
          this.selected = this.masks.length - 1;
          this.status(
            `Box starts at ${time.toFixed(2)}s. Adjust Show from / Show until to change its time range.`,
          );
        }
        this.updating = false;
        this.keyboardBoxSelected = true;
      } else {
        const hit = this.masks.findLastIndex((mask) =>
          masksAtTime([mask], time).some(
            (area) =>
              clickPoint.x >= area.x &&
              clickPoint.x <= area.x + area.width &&
              clickPoint.y >= area.y &&
              clickPoint.y <= area.y + area.height,
          ),
        );
        if (hit >= 0) this.selected = hit;
        this.keyboardBoxSelected = hit >= 0;
      }
      this.refresh();
    });
    this.canvas.addEventListener('pointercancel', () => {
      this.start = this.drag = null;
    });
    connectScopeControls(this);
  }

  status(text) {
    $('redaction-status').textContent = text;
  }

  syncPlayhead() {
    const time =
      this.trackingPreview?.time ??
      (Number.isFinite(this.video.currentTime) ? this.video.currentTime : 0);
    if (this.replayEnd != null && time >= this.replayEnd) {
      this.replayEnd = null;
      this.video.pause();
    }
    $('redaction-time').textContent = `${time.toFixed(2)}s`;
    $('redaction-seek').value = time;
    if (document.activeElement !== $('redaction-position'))
      $('redaction-position').value = time.toFixed(2);
    $('redaction-new').textContent = `Draw new box at ${time.toFixed(2)}s`;
    $('redaction-keyframe').textContent = `Set box position at ${time.toFixed(2)}s`;
    refreshScopeControls(this, time);
    return time;
  }

  deselectBox() {
    this.keyboardBoxSelected = false;
    this.updating = false;
    this.refresh();
  }

  nudgeBox(dx, dy) {
    if (this.video.seeking || this.video.readyState < 2) return;
    const track = this.selectedTrack();
    if (!track) return;
    const time = this.syncPlayhead();
    if (time < track.start || time > track.end) {
      this.status('Move the playhead inside this box’s active time range to reposition it.');
      return;
    }
    const box = masksAtTime([track], time)[0];
    if (!box) return;
    const moved = {
      x: Math.max(0, Math.min(1 - box.width, box.x + dx / this.canvas.width)),
      y: Math.max(0, Math.min(1 - box.height, box.y + dy / this.canvas.height)),
      width: box.width,
      height: box.height,
    };
    track.keyframes = track.keyframes.filter((frame) => Math.abs(frame.time - time) > 0.01);
    track.keyframes.push({ time, ...moved });
    track.keyframes.sort((a, b) => a.time - b.time);
    if (track.tracking) track.tracking.reviewed = false;
    this.status(
      `Box ${this.selected + 1} moved at ${time.toFixed(2)}s. Arrow keys: 1 pixel; Shift: 10 pixels; Esc: edit time.`,
    );
    this.refresh();
  }

  stepPreview(delta) {
    if (this.busy) return;
    this.seekTo(Math.max(0, Math.min(this.clipDuration, this.video.currentTime + delta)));
  }

  seekTo(time) {
    if (this.busy) return;
    this.replayEnd = null;
    if (!Number.isFinite(time) || time < 0 || time > this.clipDuration) {
      this.status(`Choose a timestamp between 0 and ${this.clipDuration.toFixed(2)} seconds.`);
      $('redaction-position').value = this.video.currentTime.toFixed(2);
      return;
    }
    this.video.pause();
    this.start = this.drag = null;
    this.video.currentTime = time;
    this.syncPlayhead();
  }

  selectedTrack() {
    let track = this.masks[this.selected];
    if (!track) return null;
    if (!track.keyframes) {
      track = maskAtPlayhead(track, this.video.currentTime, this.clipDuration);
      this.masks[this.selected] = track;
    }
    return track;
  }

  refresh() {
    $('redaction-find-all').disabled = this.busy || !$('redaction-find-text').value.trim();
    $('redaction-find-text').disabled = this.busy;
    if (this.selected < 0 || !this.masks[this.selected]) this.keyboardBoxSelected = false;
    $('redaction-keyboard-mode').textContent = this.keyboardBoxSelected
      ? `Box ${this.selected + 1} selected: arrows move 1px · Shift + arrows 10px · Esc deselects`
      : 'Paused preview: ← / → step 0.5s · Shift + ← / → step 0.1s · click a box to move it';
    $('redaction-deselect').disabled = this.busy || !this.keyboardBoxSelected;
    $('redaction-count').textContent =
      `${this.masks.length} solid ${this.masks.length === 1 ? 'box' : 'boxes'} · ${this.masks.some((box) => box.keyframes) ? 'keyframed segments' : 'entire video'}`;
    $('redaction-export').disabled =
      this.busy ||
      (!this.masks.length && !$('redaction-mute').checked) ||
      this.masks.some(
        (mask) => mask.tracking && (!mask.tracking.reviewed || trackingBlockReason(mask)),
      );
    $('redaction-boxes').replaceChildren();
    this.masks.forEach((box, index) => {
      const row = document.createElement('span');
      row.className = 'redaction-box-range';
      const times = document.createElement('span');
      times.textContent = `Box ${index + 1}: ${(box.start ?? 0).toFixed(2)}s – ${Math.min(box.end ?? this.clipDuration, this.clipDuration).toFixed(2)}s`;
      const select = document.createElement('button');
      select.className = 'button secondary';
      select.textContent = 'Select';
      select.setAttribute('aria-label', `Select box ${index + 1}`);
      select.disabled = this.busy;
      select.addEventListener('click', () => {
        this.selected = index;
        this.keyboardBoxSelected = true;
        this.refresh();
      });
      const remove = document.createElement('button');
      remove.className = 'button secondary';
      remove.textContent = `Remove box ${index + 1}`;
      remove.disabled = this.busy;
      remove.addEventListener('click', () => {
        this.masks.splice(index, 1);
        this.selected = Math.min(this.selected, this.masks.length - 1);
        this.refresh();
      });
      row.append(times, select, remove);
      $('redaction-boxes').append(row);
    });
    $('redaction-track').replaceChildren();
    this.masks.forEach((box, index) => {
      const option = document.createElement('option');
      option.value = index;
      option.textContent = `Box ${index + 1} · ${(box.start ?? 0).toFixed(2)}s – ${Math.min(box.end ?? this.clipDuration, this.clipDuration).toFixed(2)}s · ${box.keyframes?.length || 1} position(s)`;
      $('redaction-track').append(option);
    });
    $('redaction-track').value = this.selected;
    const selected = this.masks[this.selected];
    if (document.activeElement !== $('redaction-content-text'))
      $('redaction-content-text').value = selected ? this.contentTargets.get(selected) || '' : '';
    $('redaction-content-text').disabled = this.busy || !selected;
    $('redaction-read-text').disabled = this.busy || !selected;
    $('redaction-auto').disabled =
      this.busy || !selected || !this.contentTargets.get(selected)?.trim();
    $('redaction-auto-review').disabled =
      this.busy ||
      !selected?.tracking ||
      selected.tracking.reviewed ||
      !!trackingBlockReason(selected);
    $('redaction-auto-undo').disabled = this.busy || !selected || !this.trackUndo.has(selected);
    const tracking = selected?.tracking;
    const trackingProblem = trackingBlockReason(selected);
    $('redaction-replay-track').disabled =
      this.busy || !tracking || tracking.requiresRerun || !(tracking.positionCount >= 2);
    $('redaction-auto-status').textContent = tracking
      ? tracking.requiresRerun
        ? 'The target text changed. Run Track this text again before review/export.'
        : `${tracking.status === 'lost' ? `Text tracking stopped at ${tracking.lostAt.toFixed(2)}s: ${tracking.reason}` : 'Text-content path generated.'} ${tracking.positionCount ?? 0} positions found. ${tracking.positionCount === 0 ? 'No motion generated; the original positions are unchanged. Check the text and start frame.' : 'Use Replay tracked motion to inspect the boxes.'} ${trackingProblem ? '' : tracking.reviewed ? 'Review acknowledged.' : 'Review/correct the path, then acknowledge it before export.'}`
      : 'Read the text in the box or type its exact content, then Track this text. Local OCR finds the same text across the entire frame; no pixel-patch fallback. Non-text objects use manual keyframes.';
    if (tracking?.endedOnMissing)
      $('redaction-auto-status').textContent +=
        ` Box ends at ${selected.end.toFixed(2)}s because the text was no longer recognized. Check this boundary for an OCR miss; add a new segment if text returns.`;
    if (trackingProblem) $('redaction-auto-status').textContent += ` ${trackingProblem}`;
    if (!this.busy) {
      $('redaction-tracking-feedback').hidden = !tracking;
      if (tracking)
        $('redaction-tracking-feedback').textContent = $('redaction-auto-status').textContent;
    }
    for (const id of [
      'redaction-track',
      'redaction-keyframe',
      'redaction-from',
      'redaction-until',
      'redaction-motion',
    ])
      $(id).disabled = this.busy || !selected;
    $('redaction-from').value = selected?.start ?? 0;
    $('redaction-until').value = selected?.end ?? this.clipDuration ?? 1;
    $('redaction-motion').value = selected?.motion || 'linear';
    $('redaction-keyframes').replaceChildren();
    selected?.keyframes?.forEach((frame, index) => {
      const remove = document.createElement('button');
      remove.className = 'button secondary';
      remove.textContent = `Remove position ${frame.time.toFixed(2)}s`;
      remove.disabled = this.busy || selected.keyframes.length === 1;
      remove.addEventListener('click', () => {
        selected.keyframes.splice(index, 1);
        if (selected.tracking) selected.tracking.reviewed = false;
        this.refresh();
      });
      $('redaction-keyframes').append(remove);
    });
    this.syncPlayhead();
  }

  trackingStatus(message) {
    this.status(message);
    $('redaction-auto-status').textContent = message;
    $('redaction-tracking-feedback').textContent = message;
    $('redaction-tracking-feedback').hidden = false;
  }

  drawPreview() {
    const time = this.syncPlayhead();
    // A scan snapshot is preview-only. Never commit provisional positions or
    // draw the next decoded frame under the previous frame's box.
    const preview = this.trackingPreview;
    const masks = preview
      ? this.masks.map((mask, index) => (index === preview.index ? preview.box : mask))
      : this.masks;
    const visible = this.updating ? masks.filter((mask, index) => index !== this.selected) : masks;
    drawMaskedFrame(
      this.context,
      preview?.source ?? this.video,
      this.drag ? [...visible, this.drag] : visible,
      time,
    );
    drawMaskLabels(this.context, masks, time, {
      selected: this.keyboardBoxSelected ? this.selected : -1,
      hiddenIndex: this.updating ? this.selected : -1,
      draft: this.drag,
      draftIndex: this.updating ? this.selected : this.masks.length,
    });
  }

  async replayTrack() {
    const track = this.masks[this.selected];
    if (
      this.busy ||
      !track?.tracking ||
      track.tracking.requiresRerun ||
      track.tracking.positionCount < 2
    )
      return;
    this.video.pause();
    this.updating = false;
    try {
      const sought = mediaEvent(this.video, 'seeked');
      this.video.currentTime = track.tracking.scanStart;
      await sought;
      if (this.busy || !this.dialog.open || this.masks[this.selected] !== track) return;
      this.replayEnd = track.tracking.scanEnd;
      await this.video.play();
      this.canvas.scrollIntoView({ block: 'center' });
    } catch {
      this.replayEnd = null;
      this.trackingStatus('Replay could not start. Use Play preview or seek to inspect the path.');
    }
  }

  async open(recording) {
    if (this.dialog.open || this.busy || this.loading) return;
    this.loading = true;
    this.recording = recording;
    this.masks = [];
    this.selected = -1;
    this.keyboardBoxSelected = false;
    this.updating = false;
    this.start = this.drag = null;
    $('redaction-mute').checked = true;
    $('redaction-text-scope').value = 'video';
    this.trackingPreview = null;
    $('redaction-tracking-feedback').hidden = true;
    $('redaction-name').value = `Redacted — ${recording.title}`.slice(0, 120);
    $('redaction-progress').hidden = true;
    $('redaction-cancel').hidden = true;
    $('redaction-public-warning').hidden = !recording.url;
    this.status(
      'Play or seek to a timestamp, then draw a box. It starts at that time. Seek forward and set another position to follow scrolling. Review every transition.',
    );
    try {
      this.blob = await recordingBlob(recording);
      this.url = URL.createObjectURL(this.blob);
      this.video.muted = true;
      const loaded = mediaEvent(this.video, 'loadeddata');
      this.video.src = this.url;
      await loaded;
      this.canvas.width = this.video.videoWidth;
      this.canvas.height = this.video.videoHeight;
      $('redaction-seek').max = Number.isFinite(this.video.duration)
        ? this.video.duration
        : Math.max(recording.duration || 1, 1);
      this.clipDuration = Number($('redaction-seek').max);
      $('redaction-position').max = this.clipDuration.toFixed(2);
      this.syncPlayhead();
      this.refresh();
      this.dialog.showModal();
      const draw = () => {
        if (!this.dialog.open) return;
        this.drawPreview();
        this.frame = requestAnimationFrame(draw);
      };
      draw();
    } catch (error) {
      this.dispose();
      throw error;
    } finally {
      this.loading = false;
    }
  }

  async readContent() {
    if (this.busy || this.selected < 0) return;
    this.video.pause();
    this.updating = false;
    const track = this.selectedTrack();
    const time = this.syncPlayhead();
    const box = masksAtTime([track], time)[0];
    if (!box) {
      this.status('Move inside this box’s active time range to read its text.');
      return;
    }
    this.busy = true;
    this.onBusy(true);
    this.controller = new AbortController();
    this.dialog.querySelectorAll('input, button, select').forEach((node) => {
      node.disabled = true;
    });
    $('redaction-cancel').disabled = false;
    $('redaction-cancel').hidden = false;
    $('redaction-cancel').textContent = 'Cancel text recognition';
    this.status('Reading the text with the bundled local OCR engine. No frames are uploaded.');
    try {
      const text = await readSelectedText({
        blob: this.blob,
        box,
        time,
        signal: this.controller.signal,
      });
      this.controller.signal.throwIfAborted();
      this.contentTargets.set(track, text);
      if (track.tracking) {
        track.tracking.reviewed = false;
        track.tracking.requiresRerun = true;
      }
      this.status(
        'Text read. Confirm or correct the Text to follow field, then click Track this text.',
      );
    } catch (error) {
      this.status(error.name === 'AbortError' ? 'Text recognition cancelled.' : error.message);
    } finally {
      this.busy = false;
      this.onBusy(false);
      this.dialog.querySelectorAll('input, button, select').forEach((node) => {
        node.disabled = false;
      });
      $('redaction-cancel').hidden = true;
      $('redaction-cancel').textContent = 'Cancel export';
      this.refresh();
    }
  }

  async autoTrack() {
    if (this.busy || this.selected < 0) return;
    this.video.pause();
    this.updating = false;
    const index = this.selected;
    const track = this.selectedTrack();
    const start = this.syncPlayhead();
    const end = Math.min(this.clipDuration, track.end);
    if (start < track.start || start >= end) {
      this.trackingStatus(
        'Move the playhead inside the selected box’s time range before tracking.',
      );
      return;
    }
    const target = this.contentTargets.get(track)?.trim();
    if (!target) {
      this.trackingStatus('Read or enter the exact text to follow first.');
      return;
    }
    const previous = structuredClone(track);
    this.busy = true;
    this.onBusy(true);
    this.controller = new AbortController();
    this.dialog.querySelectorAll('input, button, select').forEach((node) => {
      node.disabled = true;
    });
    $('redaction-cancel').disabled = false;
    $('redaction-cancel').hidden = false;
    $('redaction-cancel').textContent = 'Cancel tracking';
    $('redaction-progress').hidden = false;
    $('redaction-progress').value = 0;
    this.trackingStatus(
      `Tracking box ${index + 1} from ${start.toFixed(2)}s to ${end.toFixed(2)}s with local OCR. Loading the first match…`,
    );
    this.canvas.scrollIntoView({ block: 'center' });
    const snapshot = document.createElement('canvas');
    snapshot.width = this.canvas.width;
    snapshot.height = this.canvas.height;
    const snapshotContext = snapshot.getContext('2d', { alpha: false });
    let positions = 0;
    let failureMessage;
    let lostAt;
    try {
      const result = await trackTextContent({
        blob: this.blob,
        target,
        start,
        end,
        signal: this.controller.signal,
        onProgress: (progress, frame, source) => {
          $('redaction-progress').value = progress * 100;
          snapshotContext.drawImage(source, 0, 0, snapshot.width, snapshot.height);
          this.trackingPreview = { source: snapshot, time: frame.time, box: frame, index };
          this.trackingStatus(
            `Tracking box ${index + 1} · ${++positions} positions found · ${frame.time.toFixed(2)}s / ${end.toFixed(2)}s · ${Math.round(progress * 100)}%`,
          );
          this.drawPreview();
        },
      });
      this.controller.signal.throwIfAborted();
      const keyframes = [
        ...track.keyframes.filter((frame) => frame.time < start - 0.001),
        ...result.keyframes,
      ];
      if (!result.keyframes.length) keyframes.splice(0, keyframes.length, ...track.keyframes);
      if (keyframes.length > 5000) throw new Error('Too many positions. Track a shorter segment.');
      // Missing OCR is not proof of absence: truncate but retain the review gate.
      // Ambiguity/low confidence never silently removes protection.
      const endedOnMissing =
        result.status === 'lost' && result.failure === 'missing' && result.keyframes.length > 0;
      const next = {
        ...track,
        end: endedOnMissing ? result.lostAt : track.end,
        endExclusive: endedOnMissing || track.endExclusive,
        keyframes,
        motion: 'sweep',
        tracking: {
          method: 'text-ocr',
          requiresRerun: false,
          positionCount: result.keyframes.length,
          scanStart: result.keyframes[0]?.time,
          scanEnd: endedOnMissing
            ? Math.min(end, result.lostAt + 0.25)
            : result.keyframes.at(-1)?.time,
          endedOnMissing,
          status: result.status,
          lostAt: result.lostAt,
          reason: result.reason,
          failure: result.failure,
          minimumScore: result.minimumScore,
          reviewed: false,
        },
      };
      this.trackUndo.set(next, previous);
      this.contentTargets.set(next, target);
      this.contentTargets.set(previous, target);
      this.masks[index] = next;
      lostAt = result.lostAt;
    } catch (error) {
      failureMessage =
        error.name === 'AbortError'
          ? 'Tracking cancelled. Existing positions are unchanged.'
          : `Tracking stopped: ${error.message} Existing positions are unchanged.`;
    } finally {
      this.trackingPreview = null;
      this.busy = false;
      this.onBusy(false);
      this.dialog.querySelectorAll('input, button, select').forEach((node) => {
        node.disabled = false;
      });
      $('redaction-cancel').hidden = true;
      $('redaction-cancel').textContent = 'Cancel export';
      $('redaction-progress').hidden = true;
      this.refresh();
      this.trackingStatus(failureMessage ?? $('redaction-auto-status').textContent);
      if (Number.isFinite(lostAt)) this.seekTo(lostAt);
      this.drawPreview();
    }
  }

  async export() {
    if (this.busy) return;
    this.video.pause();
    this.busy = true;
    this.onBusy(true);
    this.controller = new AbortController();
    const removeAudio = $('redaction-mute').checked;
    const masks = structuredClone(this.masks);
    const derived = {
      id: crypto.randomUUID(),
      title: $('redaction-name').value.trim() || 'Redacted recording',
      state: 'processing',
      createdAt: Date.now(),
      mimeType: 'video/mp4',
      size: 0,
      duration: this.recording.duration,
      redactedFrom: this.recording.id,
      redaction: { masks, audioRemoved: removeAudio },
      reviewed: false,
    };
    let index = 0;
    let published = false;
    this.dialog.querySelectorAll('input, button, select').forEach((node) => {
      node.disabled = true;
    });
    $('redaction-cancel').disabled = false;
    $('redaction-cancel').hidden = false;
    $('redaction-progress').hidden = false;
    $('redaction-progress').value = 0;
    this.status('Encoding a separate copy locally. Keep this tab open. Nothing is being uploaded.');
    try {
      await saveRecording(derived);
      const result = await exportRedacted({
        blob: this.blob,
        masks,
        removeAudio,
        duration: this.recording.duration,
        signal: this.controller.signal,
        onChunk: (chunk) => saveChunk(derived.id, index++, chunk),
        onProgress: (progress) => {
          $('redaction-progress').value = progress * 100;
        },
      });
      this.controller.signal.throwIfAborted();
      Object.assign(derived, result);
      this.status('Checking the encoded copy before saving…');
      derived.duration = await checkEncodedExport(
        await recordingBlob(derived),
        result.duration,
        this.controller.signal,
      );
      this.controller.signal.throwIfAborted();
      derived.state = 'ready';
      await publishRedacted(this.recording.id, derived);
      published = true;
      this.dialog.close();
      await this.onSaved(derived);
    } catch (error) {
      if (!published) await deleteRecording(derived.id).catch(() => {});
      this.status(
        error.name === 'AbortError'
          ? 'Export cancelled. The original is unchanged; no copy was published.'
          : `Export failed: ${error.message} No copy was published.`,
      );
    } finally {
      this.busy = false;
      this.onBusy(false);
      this.dialog.querySelectorAll('input, button, select').forEach((node) => {
        node.disabled = false;
      });
      $('redaction-cancel').hidden = true;
      $('redaction-progress').hidden = true;
      this.refresh();
    }
  }

  dispose() {
    this.trackingPreview = null;
    this.replayEnd = null;
    this.contentTargets = new WeakMap();
    this.trackUndo = new WeakMap();
    $('redaction-content-text').value = '';
    $('redaction-find-text').value = '';
    $('redaction-find-status').textContent = '';
    cancelAnimationFrame(this.frame);
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = this.blob = null;
  }
}
