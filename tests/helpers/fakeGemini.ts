import { vi } from 'vitest';

// Stubs globalThis.fetch with a FIFO queue of canned responses. An empty queue
// returns a promise that never resolves (it rejects only if the request is
// aborted, as a real fetch would), so tests can exercise abort and timeout.
// A 200 answer to a :streamGenerateContent request is served as server-sent
// events, one `data:` event per chunk, the way Gemini streams with alt=sse.
// The model list (GET .../v1beta/models?...) is answered apart from the queue,
// since Settings fetches it whenever it opens: set it with modelList().

export interface FakeCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

type Canned = { status: number; body: unknown } | { chunks: unknown[] } | { reject: unknown };

const sse = (chunks: unknown[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\r\n\r\n`).join('');
const answer = (text: string) => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });

export function installFakeGemini() {
  const queue: Canned[] = [];
  const calls: FakeCall[] = [];
  const modelCalls: FakeCall[] = [];
  let models: { status: number; body: unknown } = { status: 200, body: { models: [] } };

  const fake = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k.toLowerCase()] = v));
    if (/\/v1beta\/models(\?|$)/.test(String(input))) {
      modelCalls.push({ url: String(input), method: (init?.method ?? 'GET').toUpperCase(), headers, body: undefined });
      return Promise.resolve(new Response(JSON.stringify(models.body), { status: models.status, headers: { 'content-type': 'application/json' } }));
    }
    calls.push({
      url: String(input),
      method: (init?.method ?? 'GET').toUpperCase(),
      headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const next = queue.shift();
    if (!next) {
      return new Promise<Response>((_, reject) => {
        const signal = init?.signal;
        if (!signal) return;
        const abort = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      });
    }
    if ('reject' in next) return Promise.reject(next.reject);
    const streaming = String(input).includes(':streamGenerateContent');
    if ('chunks' in next || (streaming && next.status === 200)) {
      const chunks = 'chunks' in next ? next.chunks : [next.body];
      return Promise.resolve(new Response(sse(chunks), { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    }
    return Promise.resolve(
      new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } }),
    );
  };
  vi.stubGlobal('fetch', vi.fn(fake));

  return {
    calls,
    /** Requests for the model list, kept apart from `calls`. */
    modelCalls,
    /** What the model list answers from now on: the models array, or a failing status. */
    modelList(list: unknown[] | { status: number }) {
      models = Array.isArray(list) ? { status: 200, body: { models: list } } : { status: list.status, body: {} };
    },
    /** Drops replies nobody consumed (a cancelled request leaves its answer queued). */
    clearQueue() {
      queue.length = 0;
    },
    /** A successful generateContent answer whose text is the JSON of `json`. */
    reply(json: unknown) {
      queue.push({ status: 200, body: answer(JSON.stringify(json)) });
    },
    /** A successful answer whose text is the raw string (not JSON-encoded again). */
    replyText(text: string) {
      queue.push({ status: 200, body: answer(text) });
    },
    /** Any raw 200 body, e.g. a blocked response. */
    replyRaw(body: unknown) {
      queue.push({ status: 200, body });
    },
    /** A streamed answer: each raw chunk becomes one server-sent event. */
    replyChunks(chunks: unknown[]) {
      queue.push({ chunks });
    },
    /** A streamed answer whose text arrives in the given pieces, with usage on the last chunk. */
    replyPieces(pieces: string[], usage?: { promptTokenCount: number; candidatesTokenCount: number; thoughtsTokenCount?: number }) {
      queue.push({
        chunks: pieces.map((text, i) => ({
          candidates: [{ content: { parts: [{ text }] }, ...(i === pieces.length - 1 ? { finishReason: 'STOP' } : {}) }],
          ...(i === pieces.length - 1 && usage ? { usageMetadata: usage } : {}),
        })),
      });
    },
    replyStatus(status: number, body: unknown = {}) {
      queue.push({ status, body });
    },
    replyEmbeddings(vectors: number[][]) {
      queue.push({ status: 200, body: { embeddings: vectors.map((values) => ({ values })) } });
    },
    /** Make the next fetch reject, e.g. with a TypeError for offline. */
    replyReject(error: unknown) {
      queue.push({ reject: error });
    },
  };
}
