/** Sent by the background worker when the toolbar icon is clicked with the panel open. */
export const REFRESH_MESSAGE = 'recipe-rescue:refresh';

// Timer ringing, handled by the offscreen document (the only extension context
// that can play audio while the panel is closed). Offscreen documents get no
// chrome.storage, so the ring state travels by message:
//   RING_START / RING_STOP  pushed when a timer fires or is dismissed;
//   RING_QUERY              asked by the offscreen page when it loads, answered
//                           by the worker with the timers still ringing.
export const RING_START = 'recipe-rescue:ring-start';
export const RING_STOP = 'recipe-rescue:ring-stop';
export const RING_QUERY = 'recipe-rescue:ring-query';

/** A timer rings for at most this long, then goes quiet (the notification stays). */
export const RING_MS = 60_000;

export interface RingMessage {
  type: typeof RING_START | typeof RING_STOP;
  key: string;
}

/** chrome.storage.session key the worker writes when the user right-clicks an image. */
export const PENDING_IMAGE_KEY = 'pendingImage';

export interface PendingImage {
  /** PNG capture of the visible tab. */
  dataUrl: string;
  /** The image's box in CSS pixels, relative to the viewport. */
  rect: { x: number; y: number; width: number; height: number };
  dpr: number;
  /** Date.now() when the worker captured it; the panel ignores a capture older than 30 s. */
  at: number;
}

/** A capture older than this is stale: the panel opened long after the click. */
export const PENDING_IMAGE_MAX_AGE_MS = 30_000;
