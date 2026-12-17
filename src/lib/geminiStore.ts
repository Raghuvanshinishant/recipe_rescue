import { DEFAULT_EMBED_MODEL, DEFAULT_TEXT_MODEL, type GeminiSettings } from './gemini';
import { decodeVector, encodeVector } from './semantic';

// Gemini settings, the result cache and recipe embeddings, all in chrome.storage.local
// (on this computer only; the API key is never put in storage.sync).

export const SETTINGS_KEY = 'gemini.settings';
export const CACHE_KEY = 'gemini.cache';
export const EMBEDDINGS_KEY = 'gemini.embeddings';
const CACHE_LIMIT = 200;

const DEFAULTS: GeminiSettings = {
  enabled: false,
  apiKey: '',
  textModel: DEFAULT_TEXT_MODEL,
  embedModel: DEFAULT_EMBED_MODEL,
};

// Each write below is a read-modify-write of one storage key, so two in flight lose an update.
// They run one after another through this chain.
let writes: Promise<unknown> = Promise.resolve();
function serialised<T>(job: () => Promise<T>): Promise<T> {
  const run = writes.then(job, job);
  writes = run.catch(() => undefined);
  return run;
}

async function read<T>(key: string): Promise<T | undefined> {
  return (await chrome.storage.local.get(key))[key] as T | undefined;
}

export async function loadSettings(): Promise<GeminiSettings> {
  const stored = (await read<Partial<GeminiSettings>>(SETTINGS_KEY)) ?? {};
  return { ...DEFAULTS, ...stored };
}

export async function saveSettings(patch: Partial<GeminiSettings>): Promise<GeminiSettings> {
  const next: GeminiSettings = { ...(await loadSettings()), ...patch };
  next.apiKey = next.apiKey.trim();
  // A blank model name falls back to the default rather than breaking every call.
  next.textModel = next.textModel.trim() || DEFAULT_TEXT_MODEL;
  next.embedModel = next.embedModel.trim() || DEFAULT_EMBED_MODEL;
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export function cacheKey(recipeId: string, feature: string, arg?: string): string {
  return `${recipeId}|${feature}|${arg ?? ''}`;
}

// Stored as an ordered array (oldest first) so eviction does not depend on object key order.
interface CacheEntry { k: string; v: unknown }

export async function cacheGet<T>(key: string): Promise<T | undefined> {
  const entries = (await read<CacheEntry[]>(CACHE_KEY)) ?? [];
  return entries.find((e) => e.k === key)?.v as T | undefined;
}

export function cachePut(key: string, value: unknown): Promise<void> {
  return serialised(async () => {
    const entries = ((await read<CacheEntry[]>(CACHE_KEY)) ?? []).filter((e) => e.k !== key);
    entries.push({ k: key, v: value });
    await chrome.storage.local.set({ [CACHE_KEY]: entries.slice(-CACHE_LIMIT) });
  });
}

type StoredEmbeddings = Record<string, { model: string; v: string }>;

export async function loadEmbeddings(model: string): Promise<Map<string, Float32Array>> {
  const stored = (await read<StoredEmbeddings>(EMBEDDINGS_KEY)) ?? {};
  const out = new Map<string, Float32Array>();
  for (const [id, entry] of Object.entries(stored)) {
    if (entry.model === model) out.set(id, decodeVector(entry.v));
  }
  return out;
}

export function putEmbedding(id: string, model: string, vector: number[]): Promise<void> {
  return serialised(async () => {
    const stored = (await read<StoredEmbeddings>(EMBEDDINGS_KEY)) ?? {};
    stored[id] = { model, v: encodeVector(vector) };
    await chrome.storage.local.set({ [EMBEDDINGS_KEY]: stored });
  });
}

export function removeEmbedding(id: string): Promise<void> {
  return serialised(async () => {
    const stored = await read<StoredEmbeddings>(EMBEDDINGS_KEY);
    if (!stored || !(id in stored)) return;
    delete stored[id];
    await chrome.storage.local.set({ [EMBEDDINGS_KEY]: stored });
  });
}
