import { vi } from 'vitest';

// A small in-memory stand-in for the chrome.* APIs the side panel uses, so the
// real panel code can run in happy-dom. Only what the panel calls is here.

type Listener<T extends unknown[]> = (...args: T) => void;

function event<T extends unknown[]>() {
  const listeners: Array<Listener<T>> = [];
  return {
    addListener: (fn: Listener<T>) => listeners.push(fn),
    fire: (...args: T) => listeners.forEach((fn) => fn(...args)),
  };
}

function storageArea() {
  const data: Record<string, unknown> = {};
  const onChanged = event<[Record<string, { newValue?: unknown; oldValue?: unknown }>]>();
  const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
  return {
    data,
    onChanged,
    async get(keys: string | null) {
      if (keys === null) return clone(data);
      return keys in data ? { [keys]: clone(data[keys]) } : {};
    },
    async set(items: Record<string, unknown>) {
      const changes: Record<string, { newValue?: unknown; oldValue?: unknown }> = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: data[k], newValue: clone(v) };
        data[k] = clone(v);
      }
      queueMicrotask(() => onChanged.fire(changes));
    },
    async remove(key: string) {
      const old = data[key];
      delete data[key];
      queueMicrotask(() => onChanged.fire({ [key]: { oldValue: old } }));
    },
  };
}

export function installFakeChrome(pageBlocks: string[], pageUrl: string) {
  const local = storageArea();
  const session = storageArea();
  const fake = {
    storage: { local, session },
    tabs: {
      query: vi.fn(async () => [{ id: 1, windowId: 1, active: true }]),
      create: vi.fn(async () => ({})),
      onActivated: event<[unknown]>(),
      onUpdated: event<[number, { status?: string }, { active: boolean }]>(),
    },
    scripting: {
      executeScript: vi.fn(async () => [{ result: { url: pageUrl, blocks: pageBlocks } }]),
    },
    runtime: {
      onMessage: event<[unknown]>(),
      sendMessage: vi.fn(async () => undefined),
      getURL: (path: string) => `chrome-extension://test/${path}`,
    },
    notifications: { clear: vi.fn() },
    alarms: { create: vi.fn(async () => undefined), clear: vi.fn(async () => true) },
    permissions: { request: vi.fn(async (_p?: unknown) => true), contains: vi.fn(async (_p?: unknown) => true) },
    power: { requestKeepAwake: vi.fn(), releaseKeepAwake: vi.fn() },
  };
  (globalThis as unknown as { chrome: unknown }).chrome = fake;
  return fake;
}

/** Let promises, microtasks and storage events settle. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
