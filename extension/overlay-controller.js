const studioUrl = chrome.runtime.getURL('recorder.html');

async function openStudio(active = true) {
  const { recorderTab } = await chrome.storage.session.get('recorderTab');
  if (recorderTab) {
    try {
      const tab = await chrome.tabs.get(recorderTab);
      if (tab.url?.split('#')[0] === studioUrl) {
        if (active) {
          await chrome.tabs.update(tab.id, { active: true });
          await chrome.windows.update(tab.windowId, { focused: true });
        }
        return tab;
      }
    } catch {
      /* Closed workspace. */
    }
  }
  const tab = await chrome.tabs.create({ url: studioUrl, active });
  await chrome.storage.session.set({ recorderTab: tab.id });
  return tab;
}

async function getState() {
  return (
    (await chrome.storage.session.get('captureState')).captureState || { phase: 'idle', elapsed: 0 }
  );
}

async function publish(state) {
  await chrome.storage.session.set({ captureState: state });
  const { overlayTabs = [] } = await chrome.storage.session.get('overlayTabs');
  await Promise.all(
    overlayTabs.map((id) =>
      chrome.tabs.sendMessage(id, { type: 'CAPTURE_PANEL_STATE', state }).catch(() => {}),
    ),
  );
  const active = ['recording', 'paused'].includes(state.phase);
  await chrome.action.setBadgeText({
    text: active ? (state.phase === 'paused' ? 'Ⅱ' : 'REC') : '',
  });
  if (active) await chrome.action.setBadgeBackgroundColor({ color: '#b84d43' });
}

export async function openPanel(tab) {
  if (!tab.id) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['overlay.js'] });
    const { overlayTabs = [] } = await chrome.storage.session.get('overlayTabs');
    await chrome.storage.session.set({ overlayTabs: [...new Set([...overlayTabs, tab.id])] });
    await chrome.tabs.sendMessage(tab.id, { type: 'CAPTURE_PANEL_STATE', state: await getState() });
  } catch {
    // Browser settings pages, Web Store, PDFs and other protected pages cannot be injected.
    await openStudio(true);
  }
}
chrome.action.onClicked.addListener((tab) => {
  void openPanel(tab);
});

let choosing = false;
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  const fromStudio = sender.url?.split('#')[0] === studioUrl;
  const fromPanel = Boolean(sender.tab) && /^https?:/.test(sender.url || '');
  if (message.type === 'CAPTURE_STATE' && fromStudio) {
    void (async () => {
      const before = await getState();
      const state = { phase: message.phase, elapsed: message.elapsed || 0, updatedAt: Date.now() };
      await publish(state);
      const { returnTab } = await chrome.storage.session.get('returnTab');
      if (returnTab && state.phase === 'recording' && before.phase === 'choosing') {
        await chrome.tabs.update(returnTab, { active: true }).catch(() => {});
      }
      if (state.phase === 'idle' && before.phase !== 'idle') await openStudio(true);
      respond({ ok: true });
    })();
    return true;
  }
  if (message.type === 'CAPTURE_PANEL_GET' && fromPanel) {
    getState().then((state) => respond({ state }));
    return true;
  }
  if (message.type === 'CAPTURE_PANEL_LIBRARY' && fromPanel) {
    openStudio(true).then(() => respond({ ok: true }));
    return true;
  }
  if (message.type === 'CAPTURE_PANEL_CONTROL' && fromPanel) {
    if (!['pause', 'resume', 'stop'].includes(message.action)) return;
    chrome.runtime
      .sendMessage({ type: 'CAPTURE_CONTROL', action: message.action })
      .then(respond)
      .catch(() => respond({ error: 'Recorder workspace is not available. Open My recordings.' }));
    return true;
  }
  if (message.type === 'CAPTURE_PANEL_START' && fromPanel) {
    void (async () => {
      const state = await getState();
      if (choosing || state.phase !== 'idle') {
        respond({ error: 'A recording is already active.' });
        return;
      }
      choosing = true;
      await chrome.storage.session.set({ returnTab: sender.tab.id });
      await publish({ phase: 'choosing', elapsed: 0 });
      await openStudio(true);
      // No targetTab: Chrome restricts this stream ID to our extension's origin.
      const sources = ['screen', 'window', 'tab'];
      if (message.systemAudio) sources.push('audio');
      chrome.desktopCapture.chooseDesktopMedia(sources, async (streamId, options) => {
        choosing = false;
        if (!streamId) {
          await publish({ phase: 'idle', elapsed: 0 });
          respond({ error: 'Screen selection cancelled.' });
          return;
        }
        await chrome.storage.session.set({
          pendingCapture: {
            streamId,
            microphone: Boolean(message.microphone),
            systemAudio: Boolean(message.systemAudio && options?.canRequestAudioTrack),
            title: String(message.title || '').slice(0, 120),
          },
        });
        await chrome.runtime.sendMessage({ type: 'CAPTURE_PENDING' }).catch(() => {});
        respond({ ok: true });
      });
    })().catch(async () => {
      choosing = false;
      await publish({ phase: 'idle', elapsed: 0 });
      respond({ error: 'Could not open screen capture. Use My recordings to retry.' });
    });
    return true;
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { recorderTab, overlayTabs = [] } = await chrome.storage.session.get([
    'recorderTab',
    'overlayTabs',
  ]);
  await chrome.storage.session.set({ overlayTabs: overlayTabs.filter((id) => id !== tabId) });
  if (tabId === recorderTab) {
    await chrome.storage.session.remove(['recorderTab', 'pendingCapture', 'returnTab']);
    choosing = false;
    await publish({ phase: 'idle', elapsed: 0 });
  }
});
