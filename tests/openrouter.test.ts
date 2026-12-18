import { describe, expect, it, vi } from 'vitest';
import { OpenRouterError, generateOpenRouter } from '../bench/openrouter';
import type { Schema } from '../src/lib/schema';

const req = {
  system: 'sys',
  parts: [{ text: 'hi' }],
  schema: { type: 'OBJECT', properties: { name: { type: 'STRING' } }, required: ['name'] } as Schema,
};

/** An SSE body the way OpenRouter streams it: a keep-alive comment, content deltas, usage, [DONE]. */
function sse(pieces: string[], usage = { prompt_tokens: 10, completion_tokens: 6, completion_tokens_details: { reasoning_tokens: 2 }, cost: 0.00001 }) {
  const lines = [': OPENROUTER PROCESSING', ''];
  for (const p of pieces) lines.push(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}`, '');
  lines.push(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage })}`, '', 'data: [DONE]', '');
  return new Response(lines.join('\n'), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

describe('generateOpenRouter', () => {
  it('streams, sends the schema as strict structured output, and reports usage and cost', async () => {
    const fetchImpl = vi.fn(async () => sse(['{"na', 'me":"Dal"}']));
    const seen: string[] = [];
    const r = await generateOpenRouter<{ name: string }>(req, { apiKey: 'k', model: 'google/gemma', fetchImpl: fetchImpl as unknown as typeof fetch, onText: (t) => seen.push(t) });
    expect(r.value).toEqual({ name: 'Dal' });
    expect(seen).toEqual(['{"na', '{"name":"Dal"}']);
    expect(r.attempts[0]!.usage).toEqual({ inputTokens: 10, outputTokens: 4, thinkingTokens: 2 });
    expect(r.reportedCost).toBeCloseTo(0.00001);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    const body = JSON.parse(init.body as string);
    expect(body.stream).toBe(true);
    expect(body.provider).toEqual({ require_parameters: true });
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.response_format.json_schema.schema).toMatchObject({ type: 'object', required: ['name'], additionalProperties: false });
    expect(body.messages[0]).toEqual({ role: 'system', content: 'sys' });
  });

  it('retries once with the errors, and sums the cost of both attempts', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(sse(['{"title":"x"}'])).mockResolvedValueOnce(sse(['{"name":"Dal"}']));
    const r = await generateOpenRouter(req, { apiKey: 'k', model: 'm', fetchImpl });
    expect(r.attempts.map((a) => a.errors)).toEqual([['$.name: required property is missing'], []]);
    expect(r.reportedCost).toBeCloseTo(0.00002);
    const second = JSON.parse((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].body as string).messages;
    expect(second[2]).toEqual({ role: 'assistant', content: '{"title":"x"}' });
    expect(second[3].content).toContain('- $.name: required property is missing');
  });

  it('gives up after the retry with bad-answer and both attempts', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(sse(['nope'])).mockResolvedValueOnce(sse(['{}']));
    const e = await generateOpenRouter(req, { apiKey: 'k', model: 'm', fetchImpl }).catch((x) => x);
    expect(e).toBeInstanceOf(OpenRouterError);
    expect(e.code).toBe('bad-answer');
    expect(e.attempts).toHaveLength(2);
  });

  it('maps a rejected key, no credit and rate limits', async () => {
    for (const [status, code] of [[401, 'bad-key'], [402, 'no-credit'], [429, 'rate-limited'], [500, 'other']] as const) {
      const fetchImpl = vi.fn(async () => new Response('{"error":{}}', { status }));
      const e = await generateOpenRouter(req, { apiKey: 'k', model: 'm', fetchImpl }).catch((x) => x);
      expect(e.code).toBe(code);
    }
  });
});
