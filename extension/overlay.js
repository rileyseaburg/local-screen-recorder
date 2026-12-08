(() => {
  if (globalThis.__spotlessPanelToggle) {
    globalThis.__spotlessPanelToggle();
    return;
  }
  const host = document.createElement('div');
  host.setAttribute('data-spotless-capture', '');
  host.style.cssText =
    'all:initial;position:fixed;right:24px;bottom:24px;z-index:2147483647;display:block;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host{font:13px system-ui,sans-serif;color:#263d30;color-scheme:light}*{box-sizing:border-box}button,input{font:inherit}button{cursor:pointer}button:disabled{opacity:.5;cursor:default}[hidden]{display:none!important}
      .panel{width:302px;max-width:calc(100vw - 24px);background:#fbfdf7;border:1px solid #d1ddc5;border-radius:16px;box-shadow:0 14px 65px #102d2640;overflow:hidden}.head{display:flex;align-items:center;gap:9px;background:#213f35;color:#e7f5d0;padding:14px;cursor:move;touch-action:none}.mark{background:#d6ef9b;color:#263f2d;border-radius:8px;padding:4px 8px;font-weight:800}.head strong{flex:1}.close{border:0;background:transparent;color:#e7f5d0;font-size:21px;padding:0 4px}.body{padding:16px}h2{font-size:20px;letter-spacing:-.6px;margin:0 0 5px}.hint{font-size:11px;line-height:1.5;color:#718068;margin:0 0 13px}.name{width:100%;border:1px solid #d7dfce;background:white;padding:10px;border-radius:7px;margin-bottom:13px;color:#263d30}label{display:flex;align-items:center;gap:8px;margin-bottom:11px}input[type=checkbox]{accent-color:#4e7841}.actions{display:flex;gap:8px;margin-top:15px}button.main{background:#d6ef9b;border:1px solid #b8d981;color:#263d30;border-radius:8px;padding:12px;font-weight:650;flex:1}.secondary{background:white;border:1px solid #d1ddc5;border-radius:8px;padding:10px;color:#365237}.stop{background:#b34f43!important;color:white!important;border-color:#b34f43!important}.time{font-size:27px;font-variant-numeric:tabular-nums;margin:14px 0 6px}.status{font-size:10px;font-weight:700;letter-spacing:1px;color:#7b8d70}.footer{border-top:1px solid #e0e7d9;padding:11px 16px}.library{width:100%;background:none;border:0;text-align:left;color:#567147;font-size:12px}.message{font-size:11px;line-height:1.5;color:#9b4c37;margin-top:10px;overflow-wrap:anywhere}button:focus-visible,input:focus-visible{outline:3px solid #82a55c;outline-offset:2px}
    </style>
    <section class="panel" role="dialog" aria-label="Local Screen Recorder">
      <div class="head"><span class="mark">●</span><strong>local / recorder</strong><button class="close" aria-label="Hide recording panel">×</button></div>
      <div class="body"><h2>Show it. Share it.</h2><p class="hint">Record your screen. Redact before you share.</p>
        <div class="setup"><input class="name" maxlength="120" placeholder="Name this recording" aria-label="Recording name"><label><input class="mic" type="checkbox" checked>Microphone</label><label><input class="audio" type="checkbox" checked>Screen audio (when available)</label></div>
        <div class="status">READY WHEN YOU ARE</div><div class="time" hidden>00:00</div>
        <div class="actions"><button class="main start">● Start recording</button><button class="secondary pause" hidden>Pause</button><button class="main stop" hidden>■ Stop & save</button></div>
        <p class="message" role="status" aria-live="polite"></p>
      </div><div class="footer"><button class="library">My recordings & redaction editor ↗</button></div>
    </section>`;
  const $ = (selector) => root.querySelector(selector);
  let state = { phase: 'idle', elapsed: 0 };
  let drag;
  const send = async (message) => {
    try {
      const result = await chrome.runtime.sendMessage(message);
      if (result?.error) $('.message').textContent = result.error;
      return result;
    } catch {
      $('.message').textContent =
        'Extension was reloaded. Refresh this webpage and reopen the panel.';
    }
  };
  const update = (next) => {
    state = next;
    const active = ['recording', 'paused'].includes(state.phase);
    $('.setup').hidden = state.phase !== 'idle';
    $('.start').hidden = active;
    $('.start').disabled = state.phase !== 'idle';
    $('.pause').hidden = $('.stop').hidden = !active;
    $('.pause').textContent = state.phase === 'paused' ? 'Resume' : 'Pause';
    $('.status').textContent =
      {
        idle: 'READY WHEN YOU ARE',
        choosing: 'CHOOSE YOUR SCREEN…',
        recording: '● RECORDING',
        paused: 'PAUSED',
        saving: 'SAVING ON THIS DEVICE…',
      }[state.phase] || 'WORKING…';
    $('.time').hidden = !active;
  };
  $('.start').addEventListener('click', async () => {
    $('.message').textContent = '';
    update({ phase: 'choosing', elapsed: 0 });
    const result = await send({
      type: 'CAPTURE_PANEL_START',
      microphone: $('.mic').checked,
      systemAudio: $('.audio').checked,
      title: $('.name').value,
    });
    if (result?.error) update({ phase: 'idle', elapsed: 0 });
  });
  $('.pause').addEventListener('click', () =>
    send({ type: 'CAPTURE_PANEL_CONTROL', action: state.phase === 'paused' ? 'resume' : 'pause' }),
  );
  $('.stop').addEventListener('click', () =>
    send({ type: 'CAPTURE_PANEL_CONTROL', action: 'stop' }),
  );
  $('.library').addEventListener('click', () => send({ type: 'CAPTURE_PANEL_LIBRARY' }));
  $('.close').addEventListener('click', () => {
    host.style.display = 'none';
  });
  $('.head').addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    const bounds = host.getBoundingClientRect();
    drag = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    $('.head').setPointerCapture(event.pointerId);
  });
  $('.head').addEventListener('pointermove', (event) => {
    if (!drag) return;
    host.style.right = host.style.bottom = 'auto';
    host.style.left = `${Math.max(0, Math.min(innerWidth - host.offsetWidth, event.clientX - drag.x))}px`;
    host.style.top = `${Math.max(0, Math.min(innerHeight - host.offsetHeight, event.clientY - drag.y))}px`;
  });
  $('.head').addEventListener('pointerup', () => {
    drag = null;
  });
  $('.head').addEventListener('pointercancel', () => {
    drag = null;
  });
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === chrome.runtime.id && message.type === 'CAPTURE_PANEL_STATE')
      update(message.state);
  });
  setInterval(() => {
    let seconds = state.elapsed || 0;
    if (state.phase === 'recording' && state.updatedAt)
      seconds += (Date.now() - state.updatedAt) / 1000;
    seconds = Math.max(0, Math.floor(seconds));
    $('.time').textContent =
      `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }, 250);
  globalThis.__spotlessPanelToggle = () => {
    if (!host.isConnected) document.documentElement.append(host);
    host.style.display = 'block';
    send({ type: 'CAPTURE_PANEL_GET' }).then((result) => {
      if (result?.state) update(result.state);
    });
  };
  globalThis.__spotlessPanelToggle();
})();
