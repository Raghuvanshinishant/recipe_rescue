// Timers live in chrome.storage.session with a chrome.alarms alarm each, so they
// keep running when the side panel is closed. The background worker turns a
// fired alarm into a notification; the panel only draws countdowns.
//
// storage.session is cleared when the browser quits, which is right for kitchen
// timers. It is readable from extension pages and the worker by default.

export interface StoredTimer {
  /** Ends at this time (ms since epoch). */
  end: number;
  minutes: number;
  recipe: string;
  /** Short label for the notification: the step's text, trimmed. */
  step: string;
  fired?: boolean;
}

export type TimerMap = Record<string, StoredTimer>;

const STORAGE_KEY = 'timers';
export const ALARM_PREFIX = 'timer:';

/** `recipeId` is idOf(recipe): a base and its versions share a sourceUrl but not an id. */
export function timerKey(recipeId: string | undefined, stepIndex: number, minutes: number): string {
  return `${recipeId ?? 'page'}#${stepIndex}:${minutes}`;
}

export async function loadTimers(): Promise<TimerMap> {
  const data = await chrome.storage.session.get(STORAGE_KEY);
  return (data[STORAGE_KEY] as TimerMap | undefined) ?? {};
}

async function saveTimers(timers: TimerMap): Promise<void> {
  await chrome.storage.session.set({ [STORAGE_KEY]: timers });
}

export async function startTimer(key: string, timer: Omit<StoredTimer, 'end' | 'fired'>): Promise<void> {
  const timers = await loadTimers();
  const end = Date.now() + timer.minutes * 60_000;
  timers[key] = { ...timer, end };
  await saveTimers(timers);
  await chrome.alarms.create(ALARM_PREFIX + key, { when: end });
}

export async function cancelTimer(key: string): Promise<void> {
  const timers = await loadTimers();
  delete timers[key];
  await saveTimers(timers);
  await chrome.alarms.clear(ALARM_PREFIX + key);
}

export async function markFired(key: string): Promise<StoredTimer | undefined> {
  const timers = await loadTimers();
  const timer = timers[key];
  if (!timer) return undefined;
  timers[key] = { ...timer, fired: true };
  await saveTimers(timers);
  return timer;
}

export function onTimersChanged(listener: (timers: TimerMap) => void): void {
  chrome.storage.session.onChanged.addListener((changes) => {
    const change = changes[STORAGE_KEY];
    if (change) listener((change.newValue as TimerMap | undefined) ?? {});
  });
}
