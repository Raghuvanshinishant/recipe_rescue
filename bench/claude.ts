// Claude client for the benchmark only (the extension itself talks to Gemini).
// Same contract as generateDetailed() in src/lib/gemini.ts: stream the answer, validate it
// against the request's schema and check, and on failure ask once more with the errors.
// Structured output uses the same schema, converted to JSON Schema by toJsonSchema().

import Anthropic from '@anthropic-ai/sdk';
import { answerErrors, retryMessage, type Attempt, type CallOpts, type GenerateRequest, type GenerateResult } from '../src/lib/gemini';
import { toJsonSchema } from '../src/lib/schema';

export class ClaudeAnswerError extends Error {
  constructor(public code: 'bad-answer' | 'blocked' | 'other', detail: string, public attempts: Attempt[]) {
    super(`${code}: ${detail}`);
  }
}

function content(req: GenerateRequest): Anthropic.ContentBlockParam[] {
  return req.parts.map((p): Anthropic.ContentBlockParam =>
    'text' in p
      ? { type: 'text', text: p.text }
      : { type: 'image', source: { type: 'base64', media_type: p.inlineData.mimeType as 'image/png', data: p.inlineData.data } },
  );
}

export async function generateClaude<T>(
  client: Anthropic,
  model: string,
  req: GenerateRequest,
  opts: Pick<CallOpts, 'signal' | 'onText'> = {},
): Promise<GenerateResult<T>> {
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: content(req) }];
  const attempts: Attempt[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const started = performance.now();
    let firstTextMs: number | undefined;
    let text = '';
    const stream = client.messages.stream(
      {
        model,
        max_tokens: 16000,
        system: req.system,
        messages,
        output_config: { format: { type: 'json_schema', schema: toJsonSchema(req.schema) } },
      },
      { signal: opts.signal },
    );
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        firstTextMs ??= performance.now() - started;
        text += event.delta.text;
        opts.onText?.(text, attempt);
      }
    }
    const message = await stream.finalMessage();
    const thinking = message.usage.output_tokens_details?.thinking_tokens ?? 0;
    const usage = { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens - thinking, thinkingTokens: thinking };
    const ms = performance.now() - started;
    if (message.stop_reason === 'refusal') {
      attempts.push({ ms, firstTextMs, usage, errors: ['refused'] });
      throw new ClaudeAnswerError('blocked', 'refused', attempts);
    }
    const { value, errors } =
      message.stop_reason === 'max_tokens' ? { value: undefined, errors: ['the answer was cut off at max_tokens'] } : answerErrors(text, req);
    attempts.push({ ms, firstTextMs, usage, errors });
    if (!errors.length) return { value: value as T, attempts };
    // Keep the whole reply (thinking blocks included) so the retry continues the same conversation.
    // An empty reply has nothing to correct: ask again unchanged.
    if (text.trim()) messages.push({ role: 'assistant', content: message.content as Anthropic.ContentBlockParam[] }, { role: 'user', content: retryMessage(errors) });
  }
  throw new ClaudeAnswerError('bad-answer', attempts[attempts.length - 1]!.errors.join('; '), attempts);
}
