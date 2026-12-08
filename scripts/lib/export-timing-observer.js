export function observeExportTiming() {
  window.exportTiming = [];
  window.observedChunks = [];
  const record = (event, details = {}) =>
    window.exportTiming.push({ event, clock: performance.now(), ...details });
  const Original = window.MediaRecorder;
  window.MediaRecorder = class extends Original {
    constructor(...args) {
      super(...args);
      this.addEventListener('dataavailable', ({ data }) => {
        if (data.size) window.observedChunks.push(data);
      });
      for (const event of ['start', 'stop', 'dataavailable', 'error'])
        this.addEventListener(event, () => record(event));
    }
    start(...args) {
      record('start called');
      return super.start(...args);
    }
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    record('play called', {
      time: this.currentTime,
      duration: this.duration,
      rate: this.playbackRate,
    });
    this.addEventListener('ended', () => record('ended', { time: this.currentTime }), {
      once: true,
    });
    return play.apply(this, args);
  };
}
