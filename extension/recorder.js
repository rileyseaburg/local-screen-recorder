import { Capture } from './lib/capture.js';
import {
  saveRecording,
  listRecordings,
  saveChunk,
  recordingBlob,
  deleteRecording,
} from './lib/db.js';
import { duration, bytes, filename, apiUrl } from './lib/format.js';
import { checkConnection, uploadRecording } from './lib/upload.js';
import { RedactionEditor } from './redaction-editor.js';
import { importVideo } from './lib/import-video.js';

const $ = (id) => document.getElementById(id);
const LOCAL_LIMIT = 1024 * 1024 * 1024;
let settings = {};
let capture;
let current;
let timer;
let writeQueue = Promise.resolve();
let writeError;
let chunkIndex = 0;
let playerUrl;
let ready = false;
const uploads = new Set();
let redacting = false;
let importing = false;
let studioPhase = 'idle';
let lastBroadcast = 0;
let reviewRecording;
let reviewUrl;
let reviewLoading = false;
const redactionEditor = new RedactionEditor({
  onBusy(value) {
    redacting = value;
    $('start').disabled = value || !ready || Boolean(capture);
  },
  async onSaved(recording) {
    await renderLibrary();
    notice(
      'Redacted copy saved locally. Review it before sharing. The original is unchanged and may still contain PII.',
    );
    await reviewRedacted(recording);
  },
});

function notice(message, error = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('error', error);
  $('notice').hidden = !message;
}

function syncConnection() {
  const configured = Boolean(settings.apiUrl && settings.token);
  $('connection-label').textContent = configured ? 'Storage configured' : 'Connect storage';
  $('connection-dot').classList.toggle('connected', configured);
}

function setState(state) {
  const previous = studioPhase;
  studioPhase = state;
  if (state !== 'idle' || previous !== 'idle') broadcastState();
  const idle = state === 'idle';
  const busy = state === 'recording' || state === 'paused';
  $('start').hidden = busy || state === 'saving';
  $('start').disabled = !idle || !ready;
  $('pause').hidden = !busy;
  $('stop').hidden = !busy;
  $('recording-overlay').hidden = !busy;
  $('preview').hidden = !busy;
  $('stage-empty').hidden = busy;
  $('capture-status').textContent = {
    idle: 'READY WHEN YOU ARE',
    choosing: 'CHOOSE YOUR SCREEN',
    recording: 'RECORDING',
    paused: 'PAUSED',
    saving: 'SAVING LOCALLY…',
  }[state];
  $('capture-status').classList.toggle('active', busy);
  $('pause').textContent = state === 'paused' ? 'Resume' : 'Pause';
  $('paused-label').hidden = state !== 'paused';
  document.body.classList.toggle('paused', state === 'paused');
  for (const id of ['microphone', 'system-audio', 'recording-title']) $(id).disabled = !idle;
  document.title = busy
    ? `${state === 'paused' ? 'Paused' : 'Recording'} · Local Screen Recorder`
    : 'Local Screen Recorder';
}

async function finishRecording() {
  setState('saving');
  clearInterval(timer);
  try {
    await writeQueue;
    current.duration = capture.seconds();
    current.state = 'ready';
    if (writeError) current.interrupted = true;
    if (current.size) {
      await saveRecording(current);
      notice(
        current.interrupted
          ? 'Local storage ran out or recording was interrupted. Only the saved portion was recovered; preview it before sharing.'
          : 'Saved on this device. Preview it below, or upload when you’re ready to share.',
        Boolean(current.interrupted),
      );
    } else {
      await deleteRecording(current.id);
      notice('No video was saved. Try a longer recording and check available disk space.', true);
    }
  } catch {
    notice(
      'Could not finish saving. Free disk space and reopen this tab to recover previously saved chunks.',
      true,
    );
  } finally {
    capture?.release();
    capture = null;
    current = null;
    $('preview').srcObject = null;
    setState('idle');
    await renderLibrary();
  }
}

function broadcastState() {
  void chrome.runtime
    .sendMessage({ type: 'CAPTURE_STATE', phase: studioPhase, elapsed: capture?.seconds() || 0 })
    .catch(() => {});
}

async function startRecording(options = {}) {
  if (!ready || capture || redacting || importing) return;
  capture = new Capture();
  writeQueue = Promise.resolve();
  writeError = null;
  chunkIndex = 0;
  notice('');
  setState('choosing');
  try {
    if (options.streamId) {
      $('microphone').checked = Boolean(options.microphone);
      $('system-audio').checked = Boolean(options.systemAudio);
      $('recording-title').value = options.title || '';
    }
    // Invoke the screen picker immediately inside the user gesture.
    const media = await capture.prepare({
      microphone: $('microphone').checked,
      streamId: options.streamId,
      systemAudio: $('system-audio').checked,
    });
    current = {
      id: crypto.randomUUID(),
      title: $('recording-title').value.trim() || `Recording ${new Date().toLocaleString()}`,
      createdAt: Date.now(),
      duration: 0,
      size: 0,
      state: 'recording',
      mimeType: 'video/mp4',
    };
    await saveRecording(current);
    current.mimeType = capture.start({
      onChunk(blob) {
        const index = chunkIndex++;
        const seconds = capture.seconds();
        writeQueue = writeQueue
          .then(async () => {
            if (writeError) return;
            if (current.size + blob.size > LOCAL_LIMIT) {
              writeError = new Error('The local recording size limit was reached.');
              capture.stop();
              return;
            }
            await saveChunk(current.id, index, blob);
            current.size += blob.size;
            current.duration = seconds;
            await saveRecording(current);
            if (current.size >= LOCAL_LIMIT * 0.95) capture.stop();
          })
          .catch((error) => {
            writeError = error;
            capture?.stop();
          });
      },
      onStop: () => {
        void finishRecording();
      },
      onError: () => {
        current.interrupted = true;
      },
    });
    $('preview').srcObject = media.stream;
    $('timer').textContent = '00:00';
    timer = setInterval(() => {
      if (capture) $('timer').textContent = duration(capture.seconds());
      if (Date.now() - lastBroadcast > 1000) {
        lastBroadcast = Date.now();
        broadcastState();
      }
    }, 250);
    setState('recording');
    if ($('system-audio').checked && !media.hasSystemAudio)
      notice(
        'Screen audio is not being captured. Enable “Share audio” in the picker next time. Microphone audio is separate.',
      );
  } catch (error) {
    capture?.release();
    capture = null;
    if (current) await deleteRecording(current.id).catch(() => {});
    current = null;
    setState('idle');
    notice(
      error.name === 'NotAllowedError'
        ? 'Screen or microphone permission was declined. Try again, or switch off Microphone for a silent recording.'
        : `Could not start recording: ${error.message}`,
      true,
    );
  }
}
$('import-video').addEventListener('click', () => {
  if (ready && !capture && !redacting && !importing) $('import-video-file').click();
});
$('import-video-file').addEventListener('change', async () => {
  const file = $('import-video-file').files[0];
  if (!file || !ready || capture || redacting || importing) return;
  importing = true;
  $('import-video').disabled = $('start').disabled = true;
  $('import-status').textContent = 'Importing on this device only…';
  try {
    await importVideo(file);
    await renderLibrary();
    $('import-status').textContent =
      'Imported locally. Choose Redact PII below. Original file unchanged.';
  } catch (error) {
    $('import-status').textContent = `Import failed: ${error.message}`;
  } finally {
    importing = false;
    $('import-video').disabled = false;
    $('start').disabled = !ready || redacting || Boolean(capture);
    $('import-video-file').value = '';
  }
});
$('start').addEventListener('click', () => {
  void startRecording();
});

$('pause').addEventListener('click', () => {
  if (capture?.recorder?.state === 'recording') {
    capture.pause();
    setState('paused');
  } else if (capture?.recorder?.state === 'paused') {
    capture.resume();
    setState('recording');
  }
});
$('stop').addEventListener('click', () => {
  setState('saving');
  capture?.stop();
});
window.addEventListener('beforeunload', (event) => {
  if (capture || uploads.size || redacting || importing) {
    event.preventDefault();
    event.returnValue = '';
  }
});

function button(label, className, action) {
  const element = document.createElement('button');
  element.className = className;
  element.textContent = label;
  element.addEventListener('click', () =>
    Promise.resolve()
      .then(action)
      .catch((error) => notice(error.message, true)),
  );
  return element;
}

async function preview(recording) {
  const blob = await recordingBlob(recording);
  if (playerUrl) URL.revokeObjectURL(playerUrl);
  playerUrl = URL.createObjectURL(blob);
  $('player-heading').textContent = recording.title;
  $('player').src = playerUrl;
  $('player-dialog').showModal();
}

async function share(recording, card) {
  if (recording.supersededBy) {
    notice('Sharing this original is disabled. Use the separately reviewed redacted copy.', true);
    return;
  }
  if (recording.redaction && !recording.reviewed) {
    await reviewRedacted(recording);
    return;
  }
  if (redacting) return;
  if (uploads.has(recording.id)) return;
  if (!settings.apiUrl || !settings.token) {
    openSettings();
    return;
  }
  if (
    !confirm(
      'Upload this recording to your CDN? Anyone with the share link may be able to watch it.',
    )
  )
    return;
  uploads.add(recording.id);
  card.querySelectorAll('button').forEach((element) => {
    element.disabled = true;
  });
  const progress = document.createElement('progress');
  progress.max = 100;
  progress.value = 0;
  progress.setAttribute('aria-label', 'Upload progress');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  card.querySelector('.recording-details').append(progress, status);
  try {
    status.textContent = 'Connecting…';
    const target = { ...settings };
    const config = await checkConnection(target);
    const blob = await recordingBlob(recording);
    if (!blob.size) throw new Error('This recording has no saved video data.');
    if (blob.size > config.maxUploadBytes)
      throw new Error(
        `The server allows ${bytes(config.maxUploadBytes)} per video. Download this recording or increase the server limit.`,
      );
    const result = await uploadRecording(target, recording, blob, (percent) => {
      progress.value = percent;
      status.textContent = percent === 100 ? 'Finishing in MinIO…' : `Uploading ${percent}%…`;
    });
    recording.url = result.url;
    recording.uploadedAt = Date.now();
    await saveRecording(recording);
    notice('Uploaded. Use Copy link to share your video. The local copy is still here.');
  } catch (error) {
    notice(`${error.message} Your local copy has not been deleted.`, true);
  } finally {
    uploads.delete(recording.id);
    await renderLibrary();
  }
}

async function renderLibrary() {
  const recordings = (await listRecordings())
    .filter((item) => item.state === 'ready')
    .sort((a, b) => b.createdAt - a.createdAt);
  $('nav-count').textContent = $('library-count').textContent = recordings.length;
  $('empty-library').hidden = recordings.length > 0;
  // Keep in-flight cards intact so progress callbacks retain visible targets.
  for (const card of [...$('recordings').children])
    if (!uploads.has(card.dataset.id)) card.remove();
  for (const recording of recordings) {
    if (uploads.has(recording.id)) continue;
    const card = document.createElement('article');
    card.className = 'recording-card';
    card.dataset.id = recording.id;
    const thumb = button('▷', 'thumbnail', () => preview(recording));
    thumb.setAttribute('aria-label', `Preview ${recording.title}`);
    const details = document.createElement('div');
    details.className = 'recording-details';
    const title = document.createElement('h3');
    title.textContent = recording.title;
    const meta = document.createElement('p');
    meta.textContent = `${new Date(recording.createdAt).toLocaleString()} · ${duration(recording.duration)} · ${bytes(recording.size)}${recording.interrupted ? ' · Recovered — may be incomplete' : ''}`;
    const storage = document.createElement('p');
    storage.textContent = recording.url ? 'On your CDN · Link ready' : 'Only on this device';
    if (recording.redaction)
      storage.textContent = `${recording.reviewed ? 'Reviewed redacted copy' : 'Redacted copy — review required'} · ${recording.redaction.audioRemoved ? 'audio removed' : 'audio kept'}${recording.url ? ' · on CDN' : ''}`;
    if (recording.supersededBy) {
      storage.textContent = `Original — may contain PII. Share the redacted copy instead.${recording.url ? ' Original CDN copy still exists!' : ''}`;
      storage.className = 'privacy-original';
    }
    if (recording.url) storage.className = 'cloud-status';
    details.append(title, meta, storage);
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    actions.append(
      button(
        recording.supersededBy ? 'Download original' : 'Download',
        'button secondary',
        async () => {
          if (recording.redaction && !recording.reviewed) {
            await reviewRedacted(recording);
            return;
          }
          if (
            recording.supersededBy &&
            !confirm('This downloads the UNREDACTED ORIGINAL, which may contain PII. Continue?')
          )
            return;
          const url = URL.createObjectURL(await recordingBlob(recording));
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = filename(recording.title, recording.mimeType);
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        },
      ),
    );
    actions.append(
      button('Redact PII', 'button secondary', async () => {
        if (capture || redacting || importing) {
          notice('Stop recording or finish the current export first.', true);
          return;
        }
        await redactionEditor.open(recording);
      }),
    );
    if (recording.redaction && !recording.reviewed) {
      actions.append(
        button('Review redacted copy', 'button primary', () => reviewRedacted(recording)),
      );
    } else if (recording.supersededBy) {
      const blocked = button('Original sharing disabled', 'button secondary', () => {});
      blocked.disabled = true;
      actions.append(blocked);
    } else if (recording.url) {
      actions.append(
        button('Copy link ↗', 'button primary', async () => {
          try {
            await navigator.clipboard.writeText(recording.url);
            notice('Share link copied to clipboard.');
          } catch {
            notice(`Copy this share link: ${recording.url}`);
          }
        }),
      );
    } else
      actions.append(button('Upload & share ↗', 'button primary', () => share(recording, card)));
    actions.append(
      button('Delete local', 'button delete', async () => {
        if (!confirm('Delete this device’s copy permanently? Any uploaded CDN copy will remain.'))
          return;
        await deleteRecording(recording.id);
        await renderLibrary();
      }),
    );
    card.append(thumb, details, actions);
    $('recordings').append(card);
  }
}

async function reviewRedacted(recording) {
  if (reviewLoading || $('review-dialog').open) return;
  reviewLoading = true;
  try {
    const blob = await recordingBlob(recording);
    reviewRecording = recording;
    if (reviewUrl) URL.revokeObjectURL(reviewUrl);
    reviewUrl = URL.createObjectURL(blob);
    $('review-player').src = reviewUrl;
    $('review-heading').textContent = `Review: ${recording.title}`;
    $('review-approve').disabled = true;
    $('review-dialog').showModal();
  } finally {
    reviewLoading = false;
  }
}
$('review-player').addEventListener('loadeddata', () => {
  $('review-approve').disabled = false;
});
$('review-player').addEventListener('error', () => {
  $('review-approve').disabled = true;
});
$('review-close').addEventListener('click', () => $('review-dialog').close());
$('review-dialog').addEventListener('close', () => {
  $('review-player').pause();
  $('review-player').removeAttribute('src');
  $('review-player').load();
  if (reviewUrl) URL.revokeObjectURL(reviewUrl);
  reviewUrl = null;
});
$('review-approve').addEventListener('click', async () => {
  try {
    if (!reviewRecording || $('review-player').readyState < 2) return;
    await saveRecording({ ...reviewRecording, reviewed: true });
    $('review-dialog').close();
    await renderLibrary();
    notice('Review acknowledged. You can now download or share the redacted copy.');
  } catch {
    notice('Could not save review acknowledgement. Please retry.', true);
  }
});

function openSettings() {
  $('api-url').value = settings.apiUrl || 'http://localhost:8787';
  $('api-token').value = settings.token || '';
  $('settings-message').textContent = '';
  $('settings-dialog').showModal();
}
$('settings-open').addEventListener('click', openSettings);
$('settings-close').addEventListener('click', () => $('settings-dialog').close());
$('player-close').addEventListener('click', () => $('player-dialog').close());
$('player-dialog').addEventListener('close', () => {
  $('player').pause();
  $('player').removeAttribute('src');
  $('player').load();
  if (playerUrl) URL.revokeObjectURL(playerUrl);
  playerUrl = null;
});

async function readSettingsWithPermission() {
  const next = { apiUrl: apiUrl($('api-url').value.trim()), token: $('api-token').value.trim() };
  if (next.token.length < 32 || /\s/.test(next.token))
    throw new Error('Use an upload token of at least 32 characters with no spaces.');
  const granted = await chrome.permissions.request({ origins: [`${next.apiUrl}/*`] });
  if (!granted) throw new Error('Allow access to your upload server to continue.');
  return next;
}
$('settings-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const next = await readSettingsWithPermission();
    await chrome.storage.local.set({ settings: next });
    settings = next;
    syncConnection();
    $('settings-dialog').close();
    notice('Connection settings saved. Use Test connection to check server and bucket access.');
  } catch (error) {
    $('settings-message').textContent = error.message;
  }
});
$('test-connection').addEventListener('click', async () => {
  try {
    const next = await readSettingsWithPermission();
    $('settings-message').textContent = 'Checking server and bucket access…';
    const config = await checkConnection(next);
    $('settings-message').textContent =
      `Server and bucket reachable. Upload limit: ${bytes(config.maxUploadBytes)}. CDN playback still depends on public-read/CDN configuration. Save to use these settings.`;
  } catch (error) {
    $('settings-message').textContent = error.message;
  }
});

async function consumePendingCapture() {
  if (!ready) return;
  const { pendingCapture } = await chrome.storage.session.get('pendingCapture');
  if (!pendingCapture) return;
  await chrome.storage.session.remove('pendingCapture');
  if (capture || redacting) {
    notice('Finish the current recording or redaction export before starting another.', true);
    broadcastState();
    return;
  }
  await startRecording(pendingCapture);
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.type === 'CAPTURE_PENDING') {
    consumePendingCapture()
      .then(() => respond({ ok: true }))
      .catch(() => respond({ error: 'Could not start recording.' }));
    return true;
  }
  if (message.type === 'CAPTURE_CONTROL') {
    if (!capture) {
      respond({ error: 'No recording is active.' });
      return;
    }
    if (message.action === 'stop') {
      setState('saving');
      capture.stop();
    } else if (message.action === 'pause' && capture.recorder?.state === 'recording') {
      capture.pause();
      setState('paused');
    } else if (message.action === 'resume' && capture.recorder?.state === 'paused') {
      capture.resume();
      setState('recording');
    }
    respond({ ok: true });
  }
});

async function initialize() {
  settings = (await chrome.storage.local.get('settings')).settings || {};
  $('extension-id').textContent = chrome.runtime.id;
  syncConnection();
  for (const recording of await listRecordings()) {
    if (recording.state === 'processing') {
      await deleteRecording(recording.id);
      continue;
    }
    if (recording.state !== 'recording') continue;
    const blob = await recordingBlob(recording);
    if (!blob.size) {
      await deleteRecording(recording.id);
      continue;
    }
    recording.size = blob.size;
    recording.state = 'ready';
    recording.interrupted = true;
    await saveRecording(recording);
    notice(
      'Recovered a recording after an interrupted session. Preview it before sharing; the last seconds may be missing.',
      true,
    );
  }
  ready = true;
  setState('idle');
  await renderLibrary();
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id) await chrome.storage.session.set({ recorderTab: tab.id });
  await consumePendingCapture();
}

$('start').disabled = true;
// Only one tab may manage this library/capture session at a time.
navigator.locks
  .request('spotless-recorder', { ifAvailable: true }, async (lock) => {
    if (!lock) {
      notice(
        'Local Screen Recorder is already open in another tab. Use that tab, or close it and reload this one.',
        true,
      );
      return;
    }
    try {
      await initialize();
    } catch (error) {
      notice(`Could not open local recording storage: ${error.message}`, true);
    }
    await new Promise(() => {});
  })
  .catch((error) => notice(error.message, true));
