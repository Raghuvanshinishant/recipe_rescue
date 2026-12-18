import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiError, embed, errorMessage, generate, generateDetailed, listModels, testKey, type GeminiErrorCode, type GeminiSettings } from '../src/lib/gemini';
import { installFakeGemini } from './helpers/fakeGemini';
import type { Schema } from '../src/lib/schema';

const settings: GeminiSettings = { enabled: true, apiKey: 'K123', textModel: 'text-m', embedModel: 'embed-m' };
const req = { system: 'sys', parts: [{ text: 'hi' }], schema: { type: 'OBJECT' } as Schema };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(GeminiError);
    return (e as GeminiError).code;
  }
  return 'resolved';
}

describe('generate', () => {
  it('sends the key in a header, not the URL', async () => {
    const fake = installFakeGemini();
    fake.reply({ name: 'Dal' });
    await generate(req, settings);
    expect(fake.calls).toHaveLength(1);
    const c = fake.calls[0]!;
    expect(c.url).not.toContain('key=');
    expect(c.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/text-m:streamGenerateContent?alt=sse');
    expect(c.method).toBe('POST');
    expect(c.headers['x-goog-api-key']).toBe('K123');
    expect(c.body).toEqual({
      systemInstruction: { parts: [{ text: 'sys' }] },
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'OBJECT' } },
    });
  });

  it('returns the parsed JSON', async () => {
    const fake = installFakeGemini();
    fake.reply({ name: 'Dal' });
    expect(await generate(req, settings)).toEqual({ name: 'Dal' });
  });

  it('refuses before calling', async () => {
    const fake = installFakeGemini();
    expect(await codeOf(generate(req, { ...settings, enabled: false }))).toBe('off');
    expect(await codeOf(generate(req, { ...settings, apiKey: '' }))).toBe('no-key');
    expect(fake.calls).toHaveLength(0);
  });

  it('maps HTTP statuses and network failures', async () => {
    const fake = installFakeGemini();
    fake.replyStatus(429);
    expect(await codeOf(generate(req, settings))).toBe('quota');
    fake.replyStatus(400, { error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }], message: 'API key not valid' } });
    expect(await codeOf(generate(req, settings))).toBe('bad-key');
    fake.replyStatus(403);
    expect(await codeOf(generate(req, settings))).toBe('bad-key');
    fake.replyStatus(500);
    expect(await codeOf(generate(req, settings))).toBe('other');
    fake.replyStatus(400, { error: { message: 'bad schema' } });
    expect(await codeOf(generate(req, settings))).toBe('other');
    fake.replyReject(new TypeError('Failed to fetch'));
    expect(await codeOf(generate(req, settings))).toBe('offline');
  });

  it('reports blocked prompts and safety stops', async () => {
    const fake = installFakeGemini();
    fake.replyRaw({ promptFeedback: { blockReason: 'SAFETY' } });
    expect(await codeOf(generate(req, settings))).toBe('blocked');
    fake.replyRaw({ candidates: [{ finishReason: 'SAFETY' }] });
    expect(await codeOf(generate(req, settings))).toBe('blocked');
  });

  it('reports an answer that is not JSON, or missing', async () => {
    const fake = installFakeGemini();
    fake.replyText('not json');
    fake.replyText('still not json');
    expect(await codeOf(generate(req, settings))).toBe('bad-answer');
    fake.replyRaw({ candidates: [] });
    fake.replyRaw({ candidates: [] });
    expect(await codeOf(generate(req, settings))).toBe('bad-answer');
    expect(fake.calls).toHaveLength(4);
  });

  it('times out after 60 seconds of silence', async () => {
    vi.useFakeTimers();
    installFakeGemini();
    const p = codeOf(generate(req, settings));
    await vi.advanceTimersByTimeAsync(59_999);
    let settled = false;
    void p.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toBe('timeout');
  });

  it("reports aborted when the caller's signal fires", async () => {
    installFakeGemini();
    const ctl = new AbortController();
    const p = codeOf(generate(req, settings, { signal: ctl.signal }));
    ctl.abort();
    expect(await p).toBe('aborted');
  });

  it('reports aborted for a signal that is already aborted', async () => {
    const fake = installFakeGemini();
    const ctl = new AbortController();
    ctl.abort();
    expect(await codeOf(generate(req, settings, { signal: ctl.signal }))).toBe('aborted');
    expect(fake.calls).toHaveLength(0);
  });

  it('uses an injected fetchImpl', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }] })}\n\n`, { status: 200 }),
    );
    expect(await generate(req, settings, { fetchImpl: fetchImpl as unknown as typeof fetch })).toEqual({ a: 1 });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

describe('embed', () => {
  it('returns vectors in input order', async () => {
    const fake = installFakeGemini();
    fake.replyEmbeddings([[1, 2], [3, 4]]);
    expect(await embed(['a', 'b'], settings)).toEqual([[1, 2], [3, 4]]);
    const c = fake.calls[0]!;
    expect(c.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/embed-m:batchEmbedContents');
    expect(c.headers['x-goog-api-key']).toBe('K123');
    expect(c.body).toEqual({
      requests: [
        { model: 'models/embed-m', content: { parts: [{ text: 'a' }] } },
        { model: 'models/embed-m', content: { parts: [{ text: 'b' }] } },
      ],
    });
  });

  it('refuses before calling and maps errors', async () => {
    const fake = installFakeGemini();
    expect(await codeOf(embed(['a'], { ...settings, enabled: false }))).toBe('off');
    expect(fake.calls).toHaveLength(0);
    fake.replyStatus(429);
    expect(await codeOf(embed(['a'], settings))).toBe('quota');
  });

  it('rejects a mismatched number of vectors', async () => {
    const fake = installFakeGemini();
    fake.replyEmbeddings([[1]]);
    expect(await codeOf(embed(['a', 'b'], settings))).toBe('bad-answer');
  });
});

describe('testKey', () => {
  it('GETs the text model with the key in a header', async () => {
    const fake = installFakeGemini();
    fake.replyStatus(200, { name: 'models/text-m' });
    await testKey(settings);
    const c = fake.calls[0]!;
    expect(c.method).toBe('GET');
    expect(c.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/text-m');
    expect(c.headers['x-goog-api-key']).toBe('K123');
  });

  it('rejects a bad key', async () => {
    const fake = installFakeGemini();
    fake.replyStatus(403);
    expect(await codeOf(testKey(settings))).toBe('bad-key');
  });
});

describe('listModels', () => {
  const model = (id: string, methods: string[], displayName?: string) => ({ name: `models/${id}`, displayName, supportedGenerationMethods: methods });
  const pages = (...bodies: unknown[]) => {
    const urls: string[] = [];
    const headers: string[] = [];
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      urls.push(String(url));
      headers.push(new Headers(init?.headers).get('x-goog-api-key') ?? '');
      return new Response(JSON.stringify(bodies.shift() ?? {}), { status: 200 });
    }) as unknown as typeof fetch;
    return { urls, headers, fetchImpl };
  };

  it('splits text and embedding models, drops speech, image, transcription and non-Gemini models, newest first', async () => {
    const { urls, headers, fetchImpl } = pages({
      models: [
        model('gemini-3.5-flash-lite', ['generateContent', 'countTokens'], 'Gemini 3.5 Flash-Lite'),
        model('gemini-3.8-flash', ['generateContent'], 'Gemini 3.8 Flash'),
        model('gemini-3.10-pro', ['generateContent'], 'Gemini 3.10 Pro'),
        model('gemini-3.8-flash-tts', ['generateContent'], 'TTS'),
        model('gemini-3.8-flash-image', ['generateContent'], 'Image'),
        model('gemini-nano-banana-3', ['generateContent'], 'Nano Banana 3'),
        model('gemini-3.5-transcribe', ['generateContent'], 'Transcribe'),
        model('gemini-flash-latest', ['generateContent'], 'Gemini Flash Latest'),
        model('gemini-3.8-flash-preview', ['generateContent'], 'Gemini 3.8 Flash Preview'),
        model('gemini-live-3.8', ['bidiGenerateContent'], 'Live'),
        model('gemma-4-26b-it', ['generateContent'], 'Gemma'),
        model('gemini-embedding-2', ['embedContent', 'asyncBatchEmbedContent'], 'Gemini Embedding 2'),
        model('gemini-embedding-001', ['embedContent', 'asyncBatchEmbedContent'], 'Gemini Embedding 001'),
      ],
    });
    const lists = await listModels(settings, { fetchImpl });
    expect(lists.text.map((m) => m.id)).toEqual([
      'gemini-3.10-pro',
      'gemini-3.8-flash',
      'gemini-3.8-flash-preview',
      'gemini-3.5-flash-lite',
      'gemini-flash-latest',
    ]);
    expect(lists.text[1]).toEqual({ id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' });
    expect(lists.embed).toEqual([
      { id: 'gemini-embedding-2', name: 'Gemini Embedding 2' },
      { id: 'gemini-embedding-001', name: 'Gemini Embedding 001' },
    ]);
    expect(urls).toEqual(['https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000']);
    expect(headers).toEqual(['K123']);
  });

  it('follows the next page token', async () => {
    const { urls, fetchImpl } = pages(
      { models: [model('gemini-3.8-flash', ['generateContent'])], nextPageToken: 'p/2' },
      { models: [model('gemini-embedding-2', ['embedContent'])] },
    );
    const lists = await listModels(settings, { fetchImpl });
    expect(lists.text.map((m) => m.id)).toEqual(['gemini-3.8-flash']);
    expect(lists.embed.map((m) => m.id)).toEqual(['gemini-embedding-2']);
    expect(urls[1]).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&pageToken=p%2F2');
  });

  it('fails like any call: no request without a key, bad-key on a 403', async () => {
    expect(await codeOf(listModels({ ...settings, apiKey: ' ' }))).toBe('no-key');
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 403 })) as unknown as typeof fetch;
    expect(await codeOf(listModels(settings, { fetchImpl }))).toBe('bad-key');
  });
});

describe('errorMessage', () => {
  const copy: Record<GeminiErrorCode, string> = {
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
  for (const [code, text] of Object.entries(copy)) {
    it(`${code}`, () => expect(errorMessage(code as GeminiErrorCode)).toBe(text));
  }
});

describe('generate: streaming, validation and retry', () => {
  const recipeReq = {
    system: 'sys',
    parts: [{ text: 'hi' }],
    schema: { type: 'OBJECT', properties: { name: { type: 'STRING' }, n: { type: 'INTEGER' } }, required: ['name'] } as Schema,
  };

  it('reports the text as it arrives, then returns usage and timing', async () => {
    const fake = installFakeGemini();
    fake.replyPieces(['{"na', 'me":"Da', 'l"}'], { promptTokenCount: 12, candidatesTokenCount: 5, thoughtsTokenCount: 30 });
    const seen: string[] = [];
    const result = await generateDetailed<{ name: string }>(recipeReq, settings, { onText: (t) => seen.push(t) });
    expect(seen).toEqual(['{"na', '{"name":"Da', '{"name":"Dal"}']);
    expect(result.value).toEqual({ name: 'Dal' });
    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0]!.usage).toEqual({ inputTokens: 12, outputTokens: 5, thinkingTokens: 30 });
    expect(result.attempts[0]!.errors).toEqual([]);
    expect(result.attempts[0]!.firstTextMs).toBeGreaterThanOrEqual(0);
  });

  it('leaves thought parts out of the answer', async () => {
    const fake = installFakeGemini();
    fake.replyChunks([
      { candidates: [{ content: { parts: [{ text: 'thinking about dal', thought: true }] } }] },
      { candidates: [{ content: { parts: [{ text: '{"name":"Dal"}' }] }, finishReason: 'STOP' }] },
    ]);
    expect(await generate(recipeReq, settings)).toEqual({ name: 'Dal' });
  });

  it('retries once with the validation errors, and keeps the first answer in the conversation', async () => {
    const fake = installFakeGemini();
    fake.replyText('{"n":1.5}');
    fake.reply({ name: 'Dal', n: 2 });
    const attempts: number[] = [];
    const result = await generateDetailed(recipeReq, settings, { onText: (_, a) => attempts.push(a) });
    expect(result.value).toEqual({ name: 'Dal', n: 2 });
    expect(result.attempts.map((a) => a.errors)).toEqual([
      ['$.name: required property is missing', '$.n: expected an integer, got number'],
      [],
    ]);
    expect(attempts).toEqual([0, 1]);
    expect(fake.calls).toHaveLength(2);
    const second = fake.calls[1]!.body.contents;
    expect(second).toHaveLength(3);
    expect(second[1]).toEqual({ role: 'model', parts: [{ text: '{"n":1.5}' }] });
    expect(second[2].role).toBe('user');
    expect(second[2].parts[0].text).toContain('- $.name: required property is missing');
    expect(second[2].parts[0].text).toContain('- $.n: expected an integer, got number');
  });

  it('runs the request check after the schema', async () => {
    const fake = installFakeGemini();
    fake.reply({ name: '' });
    fake.reply({ name: 'Dal' });
    const check = (v: { name: string }) => (v.name ? [] : ['$.name: empty']);
    const result = await generateDetailed({ ...recipeReq, check }, settings);
    expect(result.attempts.map((a) => a.errors)).toEqual([['$.name: empty'], []]);
  });

  it('gives up after the retry with bad-answer, carrying both attempts', async () => {
    const fake = installFakeGemini();
    fake.replyText('nope');
    fake.reply({ n: 1 });
    try {
      await generate(recipeReq, settings);
      expect.unreachable();
    } catch (e) {
      const err = e as GeminiError;
      expect(err.code).toBe('bad-answer');
      expect(err.attempts).toHaveLength(2);
      expect(err.attempts![0]!.errors[0]).toMatch(/not valid JSON/);
      expect(err.attempts![1]!.errors).toEqual(['$.name: required property is missing']);
    }
    expect(fake.calls).toHaveLength(2);
  });

  it('asks again unchanged after an empty answer', async () => {
    const fake = installFakeGemini();
    fake.replyRaw({ candidates: [] });
    fake.reply({ name: 'Dal' });
    expect(await generate(recipeReq, settings)).toEqual({ name: 'Dal' });
    expect(fake.calls[1]!.body.contents).toEqual(fake.calls[0]!.body.contents);
  });

  it('does not retry a blocked answer', async () => {
    const fake = installFakeGemini();
    fake.replyChunks([{ candidates: [{ content: { parts: [{ text: '{"na' }] } }] }, { candidates: [{ finishReason: 'SAFETY' }] }]);
    expect(await codeOf(generate(recipeReq, settings))).toBe('blocked');
    expect(fake.calls).toHaveLength(1);
  });

  it('cancelling mid-stream reports aborted', async () => {
    const ctl = new AbortController();
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"na' }] } }] })}\n\n`));
          init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
        },
      });
      return new Response(body, { status: 200 });
    });
    const p = codeOf(generate(recipeReq, settings, { signal: ctl.signal, fetchImpl: fetchImpl as unknown as typeof fetch, onText: () => ctl.abort() }));
    expect(await p).toBe('aborted');
  });
});
