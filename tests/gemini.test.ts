import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiError, embed, errorMessage, generate, testKey, type GeminiErrorCode, type GeminiSettings } from '../src/lib/gemini';
import { installFakeGemini } from './helpers/fakeGemini';

const settings: GeminiSettings = { enabled: true, apiKey: 'K123', textModel: 'text-m', embedModel: 'embed-m' };
const req = { system: 'sys', parts: [{ text: 'hi' }], schema: { type: 'OBJECT' } };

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
    expect(c.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/text-m:generateContent');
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
    expect(await codeOf(generate(req, settings))).toBe('bad-answer');
    fake.replyRaw({ candidates: [] });
    expect(await codeOf(generate(req, settings))).toBe('bad-answer');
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
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }] }), { status: 200 }),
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
