// Gemini REST client. No dependencies; every failure surfaces as a GeminiError
// with a code the panel turns into a message via errorMessage().

// Model names are settings; these are only the defaults (checked 2026-12-17
// against https://aistudio.google.com/docs/models, which redirects from
// ai.google.dev): a stable Flash model that accepts images and structured
// output, and the current embedding model.
export const DEFAULT_TEXT_MODEL = 'gemini-3.8-flash';
export const DEFAULT_EMBED_MODEL = 'gemini-embedding-2';

export interface GeminiSettings {
  enabled: boolean;
  apiKey: string;
  textModel: string;
  embedModel: string;
}

export type GeminiErrorCode =
  | 'no-key' | 'off' | 'permission' | 'offline' | 'quota' | 'bad-key'
  | 'blocked' | 'bad-answer' | 'timeout' | 'aborted' | 'other';

export class GeminiError extends Error {
  constructor(public code: GeminiErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'GeminiError';
  }
}

const MESSAGES: Record<GeminiErrorCode, string> = {
  'no-key': 'Add your Gemini API key in Settings.',
  off: 'Gemini is off. Turn it on in Settings.',
  permission: "Chrome hasn't allowed Recipe Rescue to reach Gemini. Turn Gemini on again in Settings.",
  offline: "You're offline. Gemini needs a connection.",
  quota: "Gemini's free limit — try again in a minute.",
  'bad-key': "Gemini didn't accept the API key. Check it in Settings.",
  blocked: 'Gemini declined to answer this one.',
  'bad-answer': "Gemini's answer didn't make sense. Try again.",
  timeout: "Gemini didn't answer in time. Try again.",
  aborted: '',
  other: 'Something went wrong talking to Gemini.',
};

export function errorMessage(code: GeminiErrorCode): string {
  return MESSAGES[code];
}

export type Part = { text: string } | { inlineData: { mimeType: string; data: string } };
export interface GenerateRequest { system: string; parts: Part[]; schema: object }
interface CallOpts { signal?: AbortSignal; fetchImpl?: typeof fetch }

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const TIMEOUT_MS = 60_000;

/** Throws `off` / `no-key` before any request. Shared by every Gemini call and by callers that must fail first. */
export function assertReady(settings: GeminiSettings): void {
  if (!settings.enabled) throw new GeminiError('off');
  if (!settings.apiKey.trim()) throw new GeminiError('no-key');
}

async function call(url: string, init: { method: string; body?: unknown }, settings: GeminiSettings, opts: CallOpts): Promise<any> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  if (opts.signal?.aborted) throw new GeminiError('aborted');
  const timer = new AbortController();
  const handle = setTimeout(() => timer.abort(), TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timer.signal]) : timer.signal;
  try {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: init.method,
        headers: { 'x-goog-api-key': settings.apiKey.trim(), 'content-type': 'application/json' },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal,
      });
    } catch (e) {
      if (opts.signal?.aborted) throw new GeminiError('aborted');
      if (timer.signal.aborted) throw new GeminiError('timeout');
      if (e instanceof TypeError) throw new GeminiError('offline');
      throw new GeminiError('other', String(e));
    }
    let data: any;
    try {
      data = await res.json();
    } catch {
      data = undefined;
    }
    if (!res.ok) throw statusError(res.status, data);
    return data;
  } finally {
    clearTimeout(handle);
  }
}

function statusError(status: number, data: any): GeminiError {
  const detail = data?.error?.message;
  if (status === 429) return new GeminiError('quota', detail);
  if (status === 401 || status === 403) return new GeminiError('bad-key', detail);
  if (status === 400 && JSON.stringify(data ?? '').includes('API_KEY_INVALID')) return new GeminiError('bad-key', detail);
  return new GeminiError('other', `HTTP ${status}${detail ? ` ${detail}` : ''}`);
}

export async function generate<T>(req: GenerateRequest, settings: GeminiSettings, opts: CallOpts = {}): Promise<T> {
  assertReady(settings);
  const data = await call(
    `${BASE}${settings.textModel}:generateContent`,
    {
      method: 'POST',
      body: {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: req.parts }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: req.schema },
      },
    },
    settings,
    opts,
  );
  const candidate = data?.candidates?.[0];
  if (data?.promptFeedback?.blockReason || candidate?.finishReason === 'SAFETY') throw new GeminiError('blocked');
  const text = candidate?.content?.parts?.[0]?.text;
  if (typeof text !== 'string') throw new GeminiError('bad-answer', 'no answer text');
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new GeminiError('bad-answer', 'answer is not JSON');
  }
}

export async function embed(texts: string[], settings: GeminiSettings, opts: CallOpts = {}): Promise<number[][]> {
  assertReady(settings);
  const data = await call(
    `${BASE}${settings.embedModel}:batchEmbedContents`,
    {
      method: 'POST',
      body: { requests: texts.map((t) => ({ model: `models/${settings.embedModel}`, content: { parts: [{ text: t }] } })) },
    },
    settings,
    opts,
  );
  const list = data?.embeddings;
  if (!Array.isArray(list) || list.length !== texts.length || !list.every((e: any) => Array.isArray(e?.values))) {
    throw new GeminiError('bad-answer', 'embedding count mismatch');
  }
  return list.map((e: any) => e.values as number[]);
}

/** Cheap key check: GET the text model's metadata. */
export async function testKey(settings: GeminiSettings, fetchImpl?: typeof fetch): Promise<void> {
  assertReady(settings);
  await call(`${BASE}${settings.textModel}`, { method: 'GET' }, settings, { fetchImpl });
}
