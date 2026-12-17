import { RING_MS, RING_QUERY, RING_START, RING_STOP, type RingMessage } from '../lib/messages';

// Plays the timer alarm. Lives in an offscreen document because the background
// service worker has no audio, and the side panel may be closed. Chrome closes
// this page on its own about 30 s after the sound stops.

const audio = new Audio(chrome.runtime.getURL('sounds/timer.wav'));
audio.loop = true;

/** Ringing timers → when each one goes quiet on its own. */
const ringing = new Map<string, number>();

function start(key: string, until = Date.now() + RING_MS): void {
  const left = until - Date.now();
  if (left <= 0 || ringing.has(key)) return;
  ringing.set(key, window.setTimeout(() => stop(key), left));
  if (audio.paused) {
    audio.currentTime = 0;
    void audio.play().catch(() => undefined);
  }
}

function stop(key: string): void {
  const handle = ringing.get(key);
  if (handle === undefined) return;
  window.clearTimeout(handle);
  ringing.delete(key);
  if (ringing.size === 0) audio.pause();
}

chrome.runtime.onMessage.addListener((message: unknown) => {
  const m = message as Partial<RingMessage> | null;
  if (!m?.key) return;
  if (m.type === RING_START) start(m.key);
  else if (m.type === RING_STOP) stop(m.key);
});

// Catch up on timers that fired while this page was being created.
chrome.runtime
  .sendMessage({ type: RING_QUERY })
  .then((reply: { rings?: Array<{ key: string; until: number }> } | undefined) => {
    for (const ring of reply?.rings ?? []) start(ring.key, ring.until);
  })
  .catch(() => undefined);
