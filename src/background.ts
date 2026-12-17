import { PENDING_IMAGE_KEY, REFRESH_MESSAGE, RING_MS, RING_QUERY, RING_START, RING_STOP } from './lib/messages';
import { ALARM_PREFIX, cancelTimer, loadTimers, markFired } from './lib/timerStore';

// Clicking the toolbar icon does two things: it grants `activeTab` for this tab
// (so the panel may read the page), and opens the side panel. If the panel is
// already open, tell it to re-read the page.
chrome.action.onClicked.addListener((tab) => {
  if (tab.windowId === undefined) return;
  // open() must run synchronously inside the click handler (user gesture).
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => undefined);
  chrome.runtime.sendMessage({ type: REFRESH_MESSAGE }).catch(() => {
    // No panel listening yet: it reads the page itself when it loads.
  });
});

// Right-click an image: open the panel, find the image's box on the page, capture
// the visible tab, and hand both to the panel through session storage.
const MENU_ID = 'rescue-image';
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: MENU_ID, title: 'Rescue recipe from this image', contexts: ['image'] }, () => {
    void chrome.runtime.lastError; // already exists after an update
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || tab?.id === undefined || tab.windowId === undefined) return;
  const { id: tabId, windowId } = tab;
  // open() must run synchronously inside the click handler (user gesture).
  chrome.sidePanel.open({ windowId }).catch(() => undefined);
  void (async () => {
    try {
      const [found] = await chrome.scripting.executeScript({
        target: { tabId },
        func: locateImage,
        args: [info.srcUrl ?? ''],
      });
      const located = found?.result;
      if (!located) return;
      const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
      await chrome.storage.session.set({ [PENDING_IMAGE_KEY]: { dataUrl, rect: located.rect, dpr: located.dpr, at: Date.now() } });
    } catch {
      // Page not readable or capture refused: nothing to hand over.
    }
  })();
});

/** Runs in the page: must be self-contained. */
async function locateImage(srcUrl: string) {
  const img = [...document.images].find((i) => i.currentSrc === srcUrl || i.src === srcUrl);
  if (!img) return null;
  // 'instant' beats a site's scroll-behavior: smooth; the frame wait lets the scroll paint before we measure and capture.
  img.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  const r = img.getBoundingClientRect();
  return { rect: { x: r.x, y: r.y, width: r.width, height: r.height }, dpr: window.devicePixelRatio };
}

// A timer's alarm fired: notify and ring, even if the panel is closed or another
// tab is open.
chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm.name.startsWith(ALARM_PREFIX)) return;
  const key = alarm.name.slice(ALARM_PREFIX.length);
  void markFired(key).then(async (timer) => {
    if (!timer) return;
    chrome.notifications.create(alarm.name, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title: `⏰ ${timer.minutes} min timer done`,
      message: timer.step,
      contextMessage: timer.recipe,
      priority: 2,
      requireInteraction: true,
    });
    await ensureOffscreen();
    // A freshly created page may not be listening yet; it asks with RING_QUERY.
    chrome.runtime.sendMessage({ type: RING_START, key }).catch(() => undefined);
  });
});

// Dismissing or clicking the notification stops the ring and clears the timer.
chrome.notifications.onClosed.addListener((id) => dismiss(id));
chrome.notifications.onClicked.addListener((id) => {
  chrome.notifications.clear(id);
  dismiss(id);
});

function dismiss(notificationId: string): void {
  if (!notificationId.startsWith(ALARM_PREFIX)) return;
  const key = notificationId.slice(ALARM_PREFIX.length);
  chrome.runtime.sendMessage({ type: RING_STOP, key }).catch(() => undefined);
  void cancelTimer(key);
}

// The offscreen page asks which timers should still be ringing when it loads.
chrome.runtime.onMessage.addListener((message: unknown, _sender, reply) => {
  if ((message as { type?: string } | null)?.type !== RING_QUERY) return undefined;
  void loadTimers().then((timers) => {
    const rings = Object.entries(timers)
      .filter(([, t]) => t.fired && t.end + RING_MS > Date.now())
      .map(([key, t]) => ({ key, until: t.end + RING_MS }));
    reply({ rings });
  });
  return true; // reply is async
});

// ------------------------------------------------------------ offscreen page

let creating: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  const url = chrome.runtime.getURL('offscreen.html');
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  if (existing.length) return;
  // Two timers firing together must not both try to create the page.
  creating ??= chrome.offscreen
    .createDocument({
      url,
      reasons: [chrome.offscreen.Reason.AUDIO_PLAYBACK],
      justification: 'Ring the kitchen timer when it is up.',
    })
    .catch(() => undefined)
    .finally(() => {
      creating = null;
    });
  await creating;
}
