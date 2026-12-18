// Gemini REST client. No dependencies; every failure surfaces as a GeminiError
// with a code the panel turns into a message via errorMessage().
// Answers stream in (server-sent events) and are validated against the request's
// schema; an invalid answer is retried once with the validation errors.

import { parseAndValidate, type Schema } from './schema';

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
  /** Set on a `bad-answer` from generateDetailed: both rejected attempts. */
  attempts?: Attempt[];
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
export interface GenerateRequest {
  system: string;
  parts: Part[];
  schema: Schema;
  /** Checks the schema cannot express, e.g. a found recipe has steps. Same form as validate(): one line per problem. */
  check?: (value: any) => string[];
}
export interface CallOpts {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Called as the answer streams in, with all the text so far and the attempt (0, or 1 on the retry). */
  onText?: (text: string, attempt: number) => void;
}

export interface Usage { inputTokens: number; outputTokens: number; thinkingTokens: number }
/** One request to the model: how long it took, what it cost in tokens, and why its answer was rejected (empty = accepted). */
export interface Attempt { ms: number; firstTextMs?: number; usage: Usage; errors: string[] }
export interface GenerateResult<T> { value: T; attempts: Attempt[] }

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const TIMEOUT_MS = 60_000;

/** Throws `off` / `no-key` before any request. Shared by every Gemini call and by callers that must fail first. */
export function assertReady(settings: GeminiSettings): void {
  if (!settings.enabled) throw new GeminiError('off');
  if (!settings.apiKey.trim()) throw new GeminiError('no-key');
}

/** Runs `use` on the response of one request, with the 60-second timeout covering both the request and reading its body. */
async function request<R>(
  url: string,
  init: { method: string; body?: unknown },
  settings: GeminiSettings,
  opts: CallOpts,
  use: (res: Response) => Promise<R>,
): Promise<R> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  if (opts.signal?.aborted) throw new GeminiError('aborted');
  const timer = new AbortController();
  const handle = setTimeout(() => timer.abort(), TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timer.signal]) : timer.signal;
  const failed = (e: unknown): GeminiError => {
    if (e instanceof GeminiError) return e;
    if (opts.signal?.aborted) return new GeminiError('aborted');
    if (timer.signal.aborted) return new GeminiError('timeout');
    if (e instanceof TypeError) return new GeminiError('offline');
    return new GeminiError('other', String(e));
  };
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
      throw failed(e);
    }
    if (!res.ok) {
      let data: any;
      try {
        data = await res.json();
      } catch {
        data = undefined;
      }
      throw statusError(res.status, data);
    }
    try {
      return await use(res);
    } catch (e) {
      throw failed(e);
    }
  } finally {
    clearTimeout(handle);
  }
}

async function call(url: string, init: { method: string; body?: unknown }, settings: GeminiSettings, opts: CallOpts): Promise<any> {
  return request(url, init, settings, opts, async (res) => {
    try {
      return await res.json();
    } catch {
      return undefined;
    }
  });
}

function statusError(status: number, data: any): GeminiError {
  const detail = data?.error?.message;
  if (status === 429) return new GeminiError('quota', detail);
  if (status === 401 || status === 403) return new GeminiError('bad-key', detail);
  if (status === 400 && JSON.stringify(data ?? '').includes('API_KEY_INVALID')) return new GeminiError('bad-key', detail);
  return new GeminiError('other', `HTTP ${status}${detail ? ` ${detail}` : ''}`);
}

/** Splits a server-sent-events body into the JSON of each `data:` event, as the chunks arrive. */
async function* sseEvents(res: Response): AsyncGenerator<any> {
  const decoder = new TextDecoder();
  let buffer = '';
  const flush = function* (final: boolean): Generator<any> {
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = final ? '' : (events.pop() ?? '');
    for (const event of events) {
      const data = event
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (!data) continue;
      try {
        yield JSON.parse(data);
      } catch {
        throw new GeminiError('bad-answer', 'unreadable stream chunk');
      }
    }
  };
  if (!res.body) {
    buffer = await res.text();
    yield* flush(true);
    return;
  }
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    yield* flush(false);
  }
  buffer += decoder.decode();
  yield* flush(true);
}

interface Streamed { text: string; usage: Usage; ms: number; firstTextMs?: number }

/** One streamed generateContent request. The text excludes thought parts. */
async function streamOnce(contents: unknown[], req: GenerateRequest, settings: GeminiSettings, opts: CallOpts, attempt: number): Promise<Streamed> {
  const started = performance.now();
  let firstTextMs: number | undefined;
  return request(
    `${BASE}${settings.textModel}:streamGenerateContent?alt=sse`,
    {
      method: 'POST',
      body: {
        systemInstruction: { parts: [{ text: req.system }] },
        contents,
        generationConfig: { responseMimeType: 'application/json', responseSchema: req.schema },
      },
    },
    settings,
    opts,
    async (res) => {
      let text = '';
      let usage: Usage = { inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };
      for await (const chunk of sseEvents(res)) {
        const candidate = chunk?.candidates?.[0];
        if (chunk?.promptFeedback?.blockReason || candidate?.finishReason === 'SAFETY') throw new GeminiError('blocked');
        const parts: any[] = candidate?.content?.parts ?? [];
        const piece = parts.filter((p) => !p?.thought && typeof p?.text === 'string').map((p) => p.text as string).join('');
        if (piece) {
          firstTextMs ??= performance.now() - started;
          text += piece;
          opts.onText?.(text, attempt);
        }
        const meta = chunk?.usageMetadata;
        if (meta) {
          usage = {
            inputTokens: meta.promptTokenCount ?? 0,
            outputTokens: meta.candidatesTokenCount ?? 0,
            thinkingTokens: meta.thoughtsTokenCount ?? 0,
          };
        }
      }
      return { text, usage, ms: performance.now() - started, firstTextMs };
    },
  );
}

/** What the retry says: the errors, then the instruction. Shared with the benchmark's Claude client. */
export function retryMessage(errors: string[]): string {
  return `Your previous answer did not pass validation against the response schema:\n${errors.map((e) => `- ${e}`).join('\n')}\nAnswer again with the whole JSON object, following the schema exactly.`;
}

/** Validation errors for one answer: JSON, then the schema, then the request's own checks. */
export function answerErrors(text: string, req: GenerateRequest): { value?: unknown; errors: string[] } {
  if (!text.trim()) return { errors: ['the answer was empty'] };
  const { value, errors } = parseAndValidate(text, req.schema);
  if (errors.length || !req.check) return { value, errors };
  return { value, errors: req.check(value) };
}

/**
 * Streams the answer, validates it against `req.schema` (and `req.check`), and when that fails
 * asks once more with the validation errors included. A second invalid answer throws `bad-answer`;
 * the error carries both attempts so callers can still report latency and tokens.
 */
export async function generateDetailed<T>(req: GenerateRequest, settings: GeminiSettings, opts: CallOpts = {}): Promise<GenerateResult<T>> {
  assertReady(settings);
  const contents: unknown[] = [{ role: 'user', parts: req.parts }];
  const attempts: Attempt[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const answer = await streamOnce(contents, req, settings, opts, attempt);
    const { value, errors } = answerErrors(answer.text, req);
    attempts.push({ ms: answer.ms, firstTextMs: answer.firstTextMs, usage: answer.usage, errors });
    if (!errors.length) return { value: value as T, attempts };
    // An empty answer has nothing to correct (and an empty part is not allowed): just ask again.
    if (answer.text.trim()) {
      contents.push({ role: 'model', parts: [{ text: answer.text }] }, { role: 'user', parts: [{ text: retryMessage(errors) }] });
    }
  }
  const error = new GeminiError('bad-answer', attempts[attempts.length - 1]!.errors.join('; '));
  error.attempts = attempts;
  throw error;
}

export async function generate<T>(req: GenerateRequest, settings: GeminiSettings, opts: CallOpts = {}): Promise<T> {
  return (await generateDetailed<T>(req, settings, opts)).value;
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

export interface ModelChoice {
  /** What the settings store and the URLs use, e.g. `gemini-3.8-flash`. */
  id: string;
  /** Gemini's display name, e.g. "Gemini 3.8 Flash"; the id when there is none. */
  name: string;
}
export interface ModelLists { text: ModelChoice[]; embed: ModelChoice[] }

// Gemini models that generate, but not the kind of answer the panel asks for:
// speech, images, music, live audio, transcription. Names are matched because the
// list has no field for it (checked against the live list on 2026-12-18).
const NOT_FOR_ANSWERS = /tts|image|banana|audio|live|transcribe|robotics|computer-use/i;
const MAX_PAGES = 5;

/** The first version number in a model id: `gemini-3.10-pro` → [3, 10], `gemini-embedding-001` → [1]. */
function versionOf(id: string): number[] | undefined {
  const m = id.match(/-(\d+(?:\.\d+)*)(?=-|$)/);
  return m ? m[1]!.split('.').map(Number) : undefined;
}

/** Newest version first; a preview after its release; aliases with no version (`gemini-flash-latest`) last. */
function byVersion(a: ModelChoice, b: ModelChoice): number {
  const va = versionOf(a.id);
  const vb = versionOf(b.id);
  if (va && !vb) return -1;
  if (!va && vb) return 1;
  for (let i = 0; va && vb && i < Math.max(va.length, vb.length); i++) {
    const d = (vb[i] ?? 0) - (va[i] ?? 0);
    if (d !== 0) return d;
  }
  const pa = a.id.includes('preview') ? 1 : 0;
  const pb = b.id.includes('preview') ? 1 : 0;
  return pa - pb || a.id.localeCompare(b.id);
}

/**
 * The models this key can use, from Gemini's model list, newest version first.
 * Text: Gemini models that answer through generateContent, as the panel calls them.
 * Embedding: models that embed (the list names embedContent, not the batch call search uses).
 */
export async function listModels(settings: GeminiSettings, opts: CallOpts = {}): Promise<ModelLists> {
  assertReady(settings);
  const text: ModelChoice[] = [];
  const embed: ModelChoice[] = [];
  let pageToken = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = `pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const data = await call(`${BASE.slice(0, -1)}?${query}`, { method: 'GET' }, settings, opts);
    for (const m of Array.isArray(data?.models) ? data.models : []) {
      const id = typeof m?.name === 'string' ? m.name.replace(/^models\//, '') : '';
      if (!id) continue;
      const methods: unknown[] = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
      const name = typeof m.displayName === 'string' && m.displayName.trim() ? m.displayName.trim() : id;
      if (methods.includes('embedContent') || methods.includes('batchEmbedContents')) embed.push({ id, name });
      else if (methods.includes('generateContent') && id.startsWith('gemini-') && !NOT_FOR_ANSWERS.test(id)) text.push({ id, name });
    }
    pageToken = typeof data?.nextPageToken === 'string' ? data.nextPageToken : '';
    if (!pageToken) break;
  }
  return { text: text.sort(byVersion), embed: embed.sort(byVersion) };
}

/** Cheap key check: GET the text model's metadata. */
export async function testKey(settings: GeminiSettings, fetchImpl?: typeof fetch): Promise<void> {
  assertReady(settings);
  await call(`${BASE}${settings.textModel}`, { method: 'GET' }, settings, { fetchImpl });
}
