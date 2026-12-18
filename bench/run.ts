/// <reference types="node" />
// Runs the baseline task set on Gemini Flash and Claude Haiku and writes the results table.
//
//   npm run bench                       # both models, 3 repeats
//   npm run bench -- --repeats 1        # quicker
//   npm run bench -- --models claude --tasks extract-blog,fix-salty
//
// Keys come from .env.local (git ignores it): GEMINI_API_KEY and ANTHROPIC_API_KEY.

import { mkdir, writeFile } from 'node:fs/promises';
import Anthropic from '@anthropic-ai/sdk';
import { GeminiError, generateDetailed, DEFAULT_TEXT_MODEL, type Attempt } from '../src/lib/gemini';
import { ClaudeAnswerError, generateClaude } from './claude';
import { cost, renderMarkdown, summarise, type ModelSpec, type Row } from './report';
import { TASKS, type BenchTask } from './tasks';

// Prices checked 2026-12-18.
const MODELS: ModelSpec[] = [
  {
    key: 'gemini',
    label: 'Gemini 3.8 Flash',
    model: process.env.GEMINI_MODEL || DEFAULT_TEXT_MODEL,
    price: {
      input: 0.75,
      output: 3.75,
      source: 'https://ai.google.dev/gemini-api/docs/pricing',
      note: 'introductory price until 31 Dec 2026; $1.50 / $7.50 from 1 Jan 2027',
    },
  },
  {
    key: 'claude',
    label: 'Claude Haiku 5.5',
    model: process.env.CLAUDE_MODEL || 'claude-haiku-5-5',
    price: { input: 0.1, output: 0.5, source: 'https://platform.claude.com/docs/en/about-claude/pricing', note: 'prompts up to 100K tokens' },
  },
];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const repeats = Number(arg('repeats') ?? 3);
const onlyModels = arg('models')?.split(',');
const onlyTasks = arg('tasks')?.split(',');
const tasks = TASKS.filter((t) => !onlyTasks || onlyTasks.includes(t.id));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Outcome = { value?: unknown; attempts: Attempt[]; error?: string };

/** A key or account problem: no point running the other tasks, and no model result to record. */
class SetupError extends Error {}

async function runGemini(spec: ModelSpec, task: BenchTask): Promise<Outcome> {
  const settings = { enabled: true, apiKey: process.env.GEMINI_API_KEY ?? '', textModel: spec.model, embedModel: '' };
  for (let tryNo = 0; ; tryNo++) {
    try {
      return await generateDetailed(task.request, settings);
    } catch (e) {
      // The free tier allows a few requests a minute: wait and run the same task again.
      if (e instanceof GeminiError && e.code === 'quota' && tryNo < 4) {
        process.stdout.write(' (rate limited, waiting 30 s)');
        await sleep(30_000);
        continue;
      }
      if (e instanceof GeminiError && e.code === 'bad-key') throw new SetupError(e.message);
      if (e instanceof GeminiError) return { attempts: e.attempts ?? [], error: e.message };
      return { attempts: [], error: String(e) };
    }
  }
}

async function runClaude(client: Anthropic, spec: ModelSpec, task: BenchTask): Promise<Outcome> {
  try {
    return await generateClaude(client, spec.model, task.request);
  } catch (e) {
    if (e instanceof ClaudeAnswerError) return { attempts: e.attempts, error: e.message };
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new SetupError(e.message);
    return { attempts: [], error: e instanceof Error ? e.message : String(e) };
  }
}

function toRow(spec: ModelSpec, task: BenchTask, repeat: number, o: Outcome): Row {
  const tokens = o.attempts.reduce(
    (a, x) => ({
      inputTokens: a.inputTokens + x.usage.inputTokens,
      outputTokens: a.outputTokens + x.usage.outputTokens,
      thinkingTokens: a.thinkingTokens + x.usage.thinkingTokens,
    }),
    { inputTokens: 0, outputTokens: 0, thinkingTokens: 0 },
  );
  const valid = !o.error && o.value !== undefined;
  const check = valid ? task.success(o.value) : null;
  return {
    model: spec.key,
    task: task.id,
    repeat,
    valid,
    validFirst: valid && o.attempts.length === 1,
    success: valid && check === null,
    failure: o.error ?? check ?? undefined,
    attempts: o.attempts.length,
    ms: o.attempts.reduce((a, x) => a + x.ms, 0),
    firstTextMs: o.attempts[0]?.firstTextMs,
    ...tokens,
    costUsd: cost(spec.price, tokens),
  };
}

async function main(): Promise<void> {
  const want = MODELS.filter((m) => !onlyModels || onlyModels.includes(m.key));
  const ready = want.filter((m) => {
    const key = m.key === 'gemini' ? 'GEMINI_API_KEY' : 'ANTHROPIC_API_KEY';
    if (process.env[key]) return true;
    console.log(`Skipping ${m.label}: ${key} is not set (put it in .env.local).`);
    return false;
  });
  if (!ready.length) process.exit(1);
  const claude = new Anthropic({ maxRetries: 4 });

  const rows: Row[] = [];
  const ran: ModelSpec[] = [];
  for (const spec of ready) {
    console.log(`\n${spec.label} (${spec.model})`);
    const mine: Row[] = [];
    try {
      for (const task of tasks) {
        for (let repeat = 0; repeat < repeats; repeat++) {
          process.stdout.write(`  ${task.id} #${repeat + 1}`);
          const outcome = spec.key === 'gemini' ? await runGemini(spec, task) : await runClaude(claude, spec, task);
          const row = toRow(spec, task, repeat, outcome);
          mine.push(row);
          console.log(` ${row.success ? 'ok' : 'FAIL'} ${(row.ms / 1000).toFixed(2)} s${row.attempts > 1 ? ' (retried)' : ''}${row.failure ? ` — ${row.failure}` : ''}`);
        }
      }
    } catch (e) {
      if (!(e instanceof SetupError)) throw e;
      console.log(`\n  Stopped ${spec.label}: the API rejected the key (${e.message}). Check it in .env.local.`);
      continue;
    }
    rows.push(...mine);
    ran.push(spec);
    const s = summarise(mine);
    console.log(`  → ${s.success}/${s.runs} succeeded, ${s.validFirst}/${s.runs} valid first time, $${s.totalCost.toFixed(4)}`);
  }

  if (!ran.length) process.exit(1);
  const date = new Date().toISOString().slice(0, 10);
  await mkdir('bench/results', { recursive: true });
  await writeFile('bench/results/latest.json', JSON.stringify({ date, repeats, models: ran, rows }, null, 2) + '\n');
  await writeFile('docs/results.md', renderMarkdown(rows, ran, { date, repeats, tasks }));
  console.log('\nWrote docs/results.md and bench/results/latest.json');
}

void main();
