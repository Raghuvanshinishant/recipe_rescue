/// <reference types="node" />
// Runs the baseline task set on Gemini Flash and an OpenRouter model and writes the results table.
//
//   npm run bench                       # both models, 3 repeats
//   npm run bench -- --repeats 1        # quicker
//   npm run bench -- --models openrouter --tasks extract-blog,fix-salty
//
// Each model's latest full run is kept in bench/results/latest.json, so the models can be run
// on different days (a quota or an outage) and the table still shows both. A run limited
// with --tasks is printed but not saved.
//
// Keys come from .env.local (git ignores it): GEMINI_API_KEY and OPENROUTER_API_KEY.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { GeminiError, generateDetailed, DEFAULT_TEXT_MODEL, type Attempt } from '../src/lib/gemini';
import { OpenRouterError, generateOpenRouter } from './openrouter';
import { cost, renderMarkdown, summarise, type ModelSpec, type Row } from './report';
import { TASKS, type BenchTask } from './tasks';

// Gemini prices, standard tier, from https://aistudio.google.com/docs/pricing (checked 2026-12-18).
// Thinking tokens are billed as output.
const GEMINI: Record<string, { label: string; price: ModelSpec['price'] }> = {
  'gemini-3.8-flash': {
    label: 'Gemini 3.8 Flash',
    price: { input: 0.75, output: 3.75, source: 'https://aistudio.google.com/docs/pricing', note: 'introductory price until 31 Dec 2026; $1.50 / $7.50 from 1 Jan 2027' },
  },
  'gemini-3.5-flash-lite': {
    label: 'Gemini 3.5 Flash-Lite',
    price: { input: 0.3, output: 2.5, source: 'https://aistudio.google.com/docs/pricing' },
  },
};

function geminiSpec(model: string): ModelSpec {
  const known = GEMINI[model];
  if (!known) throw new Error(`No price for ${model}: add it to GEMINI in bench/run.ts`);
  return {
    key: 'gemini',
    model,
    ...known,
    remark:
      model === DEFAULT_TEXT_MODEL
        ? undefined
        : `The extension itself uses ${GEMINI[DEFAULT_TEXT_MODEL]!.label} (\`${DEFAULT_TEXT_MODEL}\`). On the day of this run it was overloaded (503s and 30–130 s waits for a one-line reply), so the benchmark used ${known.label}, from the same family and called through the same client.`,
  };
}

const MODELS: ModelSpec[] = [
  geminiSpec(process.env.GEMINI_MODEL || DEFAULT_TEXT_MODEL),
  {
    key: 'openrouter',
    // Any OpenRouter model that supports structured outputs; label and price are read from OpenRouter at start.
    label: 'Gemma 4 26B',
    model: process.env.OPENROUTER_MODEL || 'google/gemma-4-26b-a4b-it',
    price: { input: 0, output: 0, source: 'https://openrouter.ai/models' },
  },
];

const KEY_VAR: Record<ModelSpec['key'], string> = { gemini: 'GEMINI_API_KEY', openrouter: 'OPENROUTER_API_KEY' };

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const repeats = Number(arg('repeats') ?? 3);
const onlyModels = arg('models')?.split(',');
const onlyTasks = arg('tasks')?.split(',');
const tasks = TASKS.filter((t) => !onlyTasks || onlyTasks.includes(t.id));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Outcome = { value?: unknown; attempts: Attempt[]; error?: string; reportedCost?: number };

/** A key or account problem: no point running the other tasks, and no model result to record. */
class SetupError extends Error {}
/** A request limit that waiting a minute does not lift (a daily quota): stop the model, keep what ran. */
class LimitError extends Error {}

const DAILY = /per.?day|PerDay|daily/i;
/** Server busy or briefly down: worth waiting for, and not the model's answer being wrong. */
const BUSY = /HTTP 50[0234]\b|high demand|overloaded|unavailable/i;
const BUSY_WAIT_MS = 15_000;
const RATE_WAIT_MS = 30_000;
const RATE_TRIES = 4;

/** Price and display name from OpenRouter's public model list; stops if the model cannot do structured output. */
async function describeOpenRouter(spec: ModelSpec): Promise<void> {
  const res = await fetch('https://openrouter.ai/api/v1/models');
  const all = ((await res.json()) as { data: any[] }).data;
  const m = all.find((x) => x.id === spec.model);
  if (!m) throw new SetupError(`${spec.model} is not in OpenRouter's model list`);
  if (!m.supported_parameters?.includes('structured_outputs')) throw new SetupError(`${spec.model} does not support structured outputs`);
  spec.label = String(m.name ?? spec.model).replace(/^[^:]+:\s*/, '');
  spec.price = {
    input: Number(m.pricing?.prompt ?? 0) * 1e6,
    output: Number(m.pricing?.completion ?? 0) * 1e6,
    source: `https://openrouter.ai/${spec.model.replace(/:free$/, '')}`,
    note: spec.model.endsWith(':free')
      ? 'free model on OpenRouter; free requests are limited per day'
      : 'via OpenRouter; the cost column uses the cost OpenRouter reports for each request',
  };
}

async function runGemini(spec: ModelSpec, task: BenchTask): Promise<Outcome> {
  const settings = { enabled: true, apiKey: process.env.GEMINI_API_KEY ?? '', textModel: spec.model, embedModel: '' };
  for (let tryNo = 0; ; tryNo++) {
    try {
      return await generateDetailed(task.request, settings);
    } catch (e) {
      // The free tier allows a few requests a minute: wait and run the same task again.
      if (e instanceof GeminiError && e.code === 'quota') {
        if (DAILY.test(e.message) || tryNo >= RATE_TRIES) throw new LimitError(e.message);
        process.stdout.write(' (rate limited, waiting 30 s)');
        await sleep(RATE_WAIT_MS);
        continue;
      }
      if (e instanceof GeminiError && e.code === 'other' && BUSY.test(e.message) && tryNo < RATE_TRIES) {
        process.stdout.write(' (server busy, waiting 15 s)');
        await sleep(BUSY_WAIT_MS);
        continue;
      }
      if (e instanceof GeminiError && e.code === 'bad-key') throw new SetupError(e.message);
      if (e instanceof GeminiError) return { attempts: e.attempts ?? [], error: e.message };
      return { attempts: [], error: String(e) };
    }
  }
}

async function runOpenRouter(spec: ModelSpec, task: BenchTask): Promise<Outcome> {
  const opts = { apiKey: process.env.OPENROUTER_API_KEY ?? '', model: spec.model };
  for (let tryNo = 0; ; tryNo++) {
    try {
      return await generateOpenRouter(task.request, opts);
    } catch (e) {
      if (e instanceof OpenRouterError && e.code === 'rate-limited') {
        if (DAILY.test(e.message) || tryNo >= RATE_TRIES) throw new LimitError(e.message);
        process.stdout.write(' (rate limited, waiting 30 s)');
        await sleep(RATE_WAIT_MS);
        continue;
      }
      if (e instanceof OpenRouterError && e.code === 'other' && BUSY.test(e.message) && tryNo < RATE_TRIES) {
        process.stdout.write(' (server busy, waiting 15 s)');
        await sleep(BUSY_WAIT_MS);
        continue;
      }
      if (e instanceof OpenRouterError && (e.code === 'bad-key' || e.code === 'no-credit')) throw new SetupError(e.message);
      if (e instanceof OpenRouterError) return { attempts: e.attempts, error: e.message, reportedCost: (e as { reportedCost?: number }).reportedCost };
      return { attempts: [], error: e instanceof Error ? e.message : String(e) };
    }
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
    answer: valid && check !== null ? o.value : undefined,
    attempts: o.attempts.length,
    ms: o.attempts.reduce((a, x) => a + x.ms, 0),
    firstTextMs: o.attempts[0]?.firstTextMs,
    ...tokens,
    costUsd: o.reportedCost ?? cost(spec.price, tokens),
  };
}

/** Re-applies the current task checks to the saved failed answers (after a check is corrected), without calling any model. */
async function rescore(): Promise<void> {
  const saved: Record<string, SavedRun> = JSON.parse(await readFile(RESULTS, 'utf8')).models;
  const byId = new Map(TASKS.map((t) => [t.id, t]));
  for (const run of Object.values(saved)) {
    for (const r of run.rows) {
      if (r.answer === undefined || !r.valid) continue;
      const why = byId.get(r.task)!.success(r.answer);
      console.log(`${run.spec.label}, ${r.task} #${r.repeat + 1}: ${why ?? 'now passes'}`);
      r.success = why === null;
      r.failure = why ?? undefined;
      if (why === null) delete r.answer;
    }
  }
  await writeRuns(saved);
}

async function main(): Promise<void> {
  if (process.argv.includes('--rescore')) return rescore();
  const want = MODELS.filter((m) => !onlyModels || onlyModels.includes(m.key));
  const ready = want.filter((m) => {
    const key = KEY_VAR[m.key];
    if (process.env[key]) return true;
    console.log(`Skipping ${m.label}: ${key} is not set (put it in .env.local).`);
    return false;
  });
  if (!ready.length) process.exit(1);

  const rows: Row[] = [];
  const ran: ModelSpec[] = [];
  const stopped: Record<string, string> = {};
  const planned = tasks.length * repeats;
  for (const spec of ready) {
    const mine: Row[] = [];
    try {
      if (spec.key === 'openrouter') await describeOpenRouter(spec);
      console.log(`\n${spec.label} (${spec.model}): ${planned} runs`);
      for (const task of tasks) {
        for (let repeat = 0; repeat < repeats; repeat++) {
          process.stdout.write(`  ${task.id} #${repeat + 1}`);
          const outcome = spec.key === 'gemini' ? await runGemini(spec, task) : await runOpenRouter(spec, task);
          const row = toRow(spec, task, repeat, outcome);
          mine.push(row);
          console.log(` ${row.success ? 'ok' : 'FAIL'} ${(row.ms / 1000).toFixed(2)} s${row.attempts > 1 ? ' (retried)' : ''}${row.failure ? ` — ${row.failure}` : ''}`);
        }
      }
    } catch (e) {
      if (e instanceof SetupError) {
        console.log(`\n  Skipped ${spec.label}: ${e.message}. Check the key, credit or model in .env.local.`);
        continue;
      }
      if (!(e instanceof LimitError)) throw e;
      // Not a model failure: record what ran, say the rest did not, and do not count it against the model.
      stopped[spec.key] = `stopped after ${mine.length} of ${planned} runs: the API's request limit ran out (${e.message.slice(0, 160)})`;
      console.log(`\n  Stopped ${spec.label} — ${stopped[spec.key]}. Re-run later with --models ${spec.key}.`);
      if (!mine.length) continue;
    }
    rows.push(...mine);
    ran.push(spec);
    const s = summarise(mine);
    console.log(`  → ${s.success}/${s.runs} succeeded, ${s.validFirst}/${s.runs} valid first time, $${s.totalCost.toFixed(4)}`);
  }

  if (!ran.length) process.exit(1);
  if (onlyTasks) {
    console.log('\nA run limited with --tasks is not saved.');
    return;
  }
  await save(ran, rows, stopped);
}

interface SavedRun { spec: ModelSpec; date: string; repeats: number; stopped?: string; rows: Row[] }
const RESULTS = 'bench/results/latest.json';

/** Replaces this run's models in the saved results, keeps the others, and rewrites the table from all of them. */
async function save(ran: ModelSpec[], rows: Row[], stopped: Record<string, string>): Promise<void> {
  let saved: Record<string, SavedRun> = {};
  try {
    saved = JSON.parse(await readFile(RESULTS, 'utf8')).models ?? {};
  } catch {
    /* first run */
  }
  const date = new Date().toISOString().slice(0, 10);
  for (const spec of ran) saved[spec.key] = { spec, date, repeats, stopped: stopped[spec.key], rows: rows.filter((r) => r.model === spec.key) };
  await writeRuns(saved);
}

async function writeRuns(saved: Record<string, SavedRun>): Promise<void> {
  const runs = MODELS.map((m) => saved[m.key]).filter((r): r is SavedRun => r !== undefined);
  const dates = [...new Set(runs.map((r) => r.date))].join(' and ');
  const counts = [...new Set(runs.map((r) => r.repeats))].join(' / ');
  await mkdir('bench/results', { recursive: true });
  await writeFile(RESULTS, JSON.stringify({ models: saved }, null, 2) + '\n');
  await writeFile(
    'docs/results.md',
    renderMarkdown(runs.flatMap((r) => r.rows), runs.map((r) => r.spec), {
      date: dates,
      repeats: counts,
      tasks,
      stopped: Object.fromEntries(runs.filter((r) => r.stopped).map((r) => [r.spec.key, r.stopped!])),
    }),
  );
  console.log(`\nWrote docs/results.md and ${RESULTS}`);
}

void main();
