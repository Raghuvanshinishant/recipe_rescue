// OpenRouter client for the benchmark only (the extension itself talks to Gemini).
// Same contract as generateDetailed() in src/lib/gemini.ts: stream the answer, validate it
// against the request's schema and check, and on failure ask once more with the errors.
// Structured output uses the same schema, converted to JSON Schema by toJsonSchema(), and
// `provider.require_parameters` keeps OpenRouter on providers that honour it.

import { answerErrors, retryMessage, type Attempt, type GenerateRequest, type GenerateResult } from '../src/lib/gemini';
import { toJsonSchema } from '../src/lib/schema';

const URL = 'https://openrouter.ai/api/v1/chat/completions';
const TIMEOUT_MS = 120_000;

export type OpenRouterErrorCode = 'bad-key' | 'no-credit' | 'rate-limited' | 'bad-answer' | 'other';

export class OpenRouterError extends Error {
  constructor(public code: OpenRouterErrorCode, detail: string, public attempts: Attempt[] = []) {
    super(`${code}: ${detail}`);
  }
}

export interface OpenRouterOpts {
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  onText?: (text: string, attempt: number) => void;
}

type Message = { role: 'system' | 'user' | 'assistant'; content: string | unknown[] };

function userContent(req: GenerateRequest): unknown[] {
  return req.parts.map((p) =>
    'text' in p
      ? { type: 'text', text: p.text }
      : { type: 'image_url', image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` } },
  );
}

function statusError(status: number, body: string): OpenRouterError {
  const detail = `HTTP ${status} ${body.slice(0, 300)}`;
  if (status === 401 || status === 403) return new OpenRouterError('bad-key', detail);
  if (status === 402) return new OpenRouterError('no-credit', detail);
  if (status === 429) return new OpenRouterError('rate-limited', detail);
  return new OpenRouterError('other', detail);
}

/** The JSON of each `data:` line; skips OpenRouter's `: keep-alive` comments and the final [DONE]. */
async function* events(res: Response): AsyncGenerator<any> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = done ? '' : (lines.pop() ?? '');
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      yield JSON.parse(data);
    }
    if (done) return;
  }
}

interface Streamed { text: string; attempt: Attempt; reportedCost?: number }

async function streamOnce(messages: Message[], req: GenerateRequest, opts: OpenRouterOpts, attempt: number): Promise<Streamed> {
  const started = performance.now();
  const res = await (opts.fetchImpl ?? fetch)(URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${opts.apiKey}`, 'content-type': 'application/json', 'x-title': 'Recipe Rescue benchmark' },
    body: JSON.stringify({
      model: opts.model,
      stream: true,
      messages,
      response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: toJsonSchema(req.schema) } },
      provider: { require_parameters: true },
      usage: { include: true },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok || !res.body) throw statusError(res.status, await res.text().catch(() => ''));
  let text = '';
  let firstTextMs: number | undefined;
  let usage = { inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };
  let reportedCost: number | undefined;
  let finish: string | undefined;
  for await (const chunk of events(res)) {
    // An error after the stream started arrives as a chunk, not as an HTTP status.
    if (chunk.error) throw new OpenRouterError(chunk.error.code === 429 ? 'rate-limited' : 'other', chunk.error.message ?? 'stream error');
    const choice = chunk.choices?.[0];
    const piece: string | undefined = choice?.delta?.content;
    if (piece) {
      firstTextMs ??= performance.now() - started;
      text += piece;
      opts.onText?.(text, attempt);
    }
    finish = choice?.finish_reason ?? finish;
    if (chunk.usage) {
      const reasoning = chunk.usage.completion_tokens_details?.reasoning_tokens ?? 0;
      usage = { inputTokens: chunk.usage.prompt_tokens ?? 0, outputTokens: (chunk.usage.completion_tokens ?? 0) - reasoning, thinkingTokens: reasoning };
      if (typeof chunk.usage.cost === 'number') reportedCost = chunk.usage.cost;
    }
  }
  const errors = finish === 'length' ? ['the answer was cut off at the token limit'] : [];
  return { text, attempt: { ms: performance.now() - started, firstTextMs, usage, errors }, reportedCost };
}

/** Like generateDetailed(), plus the cost OpenRouter reports for each attempt (summed). */
export async function generateOpenRouter<T>(req: GenerateRequest, opts: OpenRouterOpts): Promise<GenerateResult<T> & { reportedCost?: number }> {
  const messages: Message[] = [
    { role: 'system', content: req.system },
    { role: 'user', content: userContent(req) },
  ];
  const attempts: Attempt[] = [];
  let reportedCost: number | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const answer = await streamOnce(messages, req, opts, attempt);
    if (answer.reportedCost !== undefined) reportedCost = (reportedCost ?? 0) + answer.reportedCost;
    const { value, errors } = answer.attempt.errors.length ? { value: undefined, errors: answer.attempt.errors } : answerErrors(answer.text, req);
    attempts.push({ ...answer.attempt, errors });
    if (!errors.length) return { value: value as T, attempts, reportedCost };
    // An empty answer has nothing to correct: ask again unchanged.
    if (answer.text.trim()) messages.push({ role: 'assistant', content: answer.text }, { role: 'user', content: retryMessage(errors) });
  }
  const error = new OpenRouterError('bad-answer', attempts[attempts.length - 1]!.errors.join('; '), attempts);
  throw Object.assign(error, { reportedCost });
}
