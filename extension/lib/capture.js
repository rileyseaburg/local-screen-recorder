import { recordingMimeType } from './video-format.js';

// Owns media only; UI and persistent storage live elsewhere.
export class Capture {
  streams = [];
  elapsed = 0;
  startedAt = 0;
  recorder = null;
  audioContext = null;
  stopped = false;

  async prepare({ microphone, systemAudio, streamId }) {
    try {
      const screen = streamId
        ? await navigator.mediaDevices.getUserMedia({
            video: {
              mandatory: {
                chromeMediaSource: 'desktop',
                chromeMediaSourceId: streamId,
                maxWidth: 1920,
                maxHeight: 1080,
                maxFrameRate: 30,
              },
            },
            audio: systemAudio
              ? {
                  mandatory: {
                    chromeMediaSource: 'desktop',
                    chromeMediaSourceId: streamId,
                  },
                }
              : false,
          })
        : await navigator.mediaDevices.getDisplayMedia({
            video: {
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 30, max: 30 },
            },
            audio: systemAudio,
            selfBrowserSurface: 'exclude',
            surfaceSwitching: 'include',
            systemAudio: systemAudio ? 'include' : 'exclude',
          });
      this.streams.push(screen);
      if (microphone) {
        const mic = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: false,
        });
        this.streams.push(mic);
      }
      const audioStreams = this.streams.filter((stream) => stream.getAudioTracks().length);
      let audioTracks = [];
      if (audioStreams.length) {
        this.audioContext = new AudioContext();
        await this.audioContext.resume();
        const destination = this.audioContext.createMediaStreamDestination();
        for (const stream of audioStreams) {
          this.audioContext
            .createMediaStreamSource(new MediaStream(stream.getAudioTracks()))
            .connect(destination);
        }
        audioTracks = destination.stream.getAudioTracks();
        this.streams.push(destination.stream);
      }
      this.stream = new MediaStream([...screen.getVideoTracks(), ...audioTracks]);
      this.screenTrack = screen.getVideoTracks()[0];
      return { stream: this.stream, hasSystemAudio: screen.getAudioTracks().length > 0 };
    } catch (error) {
      this.release();
      throw error;
    }
  }

  start({ onChunk, onStop, onError }) {
    const mimeType = recordingMimeType(this.stream.getAudioTracks().length > 0);
    this.recorder = new MediaRecorder(this.stream, {
      mimeType,
      videoBitsPerSecond: 4_000_000,
      audioBitsPerSecond: 128_000,
    });
    this.recorder.ondataavailable = (event) => {
      if (event.data.size) onChunk(event.data);
    };
    this.recorder.onerror = (event) => {
      onError(event.error || new Error('Recording failed.'));
      this.stop();
    };
    this.recorder.onstop = () => {
      if (!this.stopped) this.freezeClock();
      this.stopped = true;
      this.release();
      onStop();
    };
    this.screenTrack.onended = () => this.stop();
    if (this.screenTrack.readyState === 'ended')
      throw new Error('Screen sharing ended before the recording started.');
    this.recorder.start(1000);
    this.startedAt = performance.now();
    return this.recorder.mimeType;
  }

  seconds() {
    return (this.elapsed + (this.startedAt ? performance.now() - this.startedAt : 0)) / 1000;
  }

  freezeClock() {
    if (this.startedAt) this.elapsed += performance.now() - this.startedAt;
    this.startedAt = 0;
  }

  pause() {
    if (this.recorder?.state !== 'recording') return;
    this.recorder.pause();
    this.freezeClock();
  }

  resume() {
    if (this.recorder?.state !== 'paused') return;
    this.recorder.resume();
    this.startedAt = performance.now();
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.freezeClock();
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.release();
  }

  release() {
    for (const stream of this.streams) stream.getTracks().forEach((track) => track.stop());
    this.streams = [];
    if (this.audioContext) this.audioContext.close().catch(() => {});
    this.audioContext = null;
  }
}
