# Recipe Rescue

A Chrome extension that turns a cluttered recipe page into a clean card in the side panel:
scaling, unit conversion, cook mode, timers, a recipe box and a shopping list. It reads the
page's schema.org `Recipe` data, so it works on any site that publishes it.

With your own Gemini key it can also read recipe pages without that data and photos of recipes,
make diet, equipment and language versions, fix a dish while you cook, find hidden allergens and
search your saved recipes by meaning.

## Gemini: streaming, schema and retry

- **Off by default.** In ⚙ Settings, paste a free key from
  [Google AI Studio](https://aistudio.google.com/apikey) and switch **Use Gemini** on. The key
  stays in `chrome.storage.local` on this computer.
- **Model dropdowns** list the models your key can use (default `gemini-3.8-flash`).
- **Streaming:** answers appear while they arrive: the recipe name, the ingredient and step
  counts, and the line being written.
- **Schema:** every request sends a JSON schema as structured output (`src/lib/prompts.ts`).
- **Validation and retry:** every answer is checked against the schema plus a per-feature check.
  If it fails, the errors are sent back and the model answers once more (`src/lib/gemini.ts`).
- **What is sent:** only what you act on: a ✨ button, a photo, a search by meaning, or saving
  a recipe. Opening a page sends nothing.

## Benchmark

12 baseline tasks (`bench/tasks.ts`), 3 runs each, on two models, 18 Dec 2026.
Full table: [`docs/results.md`](docs/results.md).

|  | Gemini 3.5 Flash-Lite | Nemotron 3.5 Super VL (free, OpenRouter) |
| --- | --- | --- |
| Success | 94% (34/36) | 75% (27/36) |
| Valid JSON, first answer | 75% (27/36) | 81% (29/36) |
| Valid JSON, after one retry | 94% (34/36) | 81% (29/36) |
| Latency, median / p95 | 5.1 s / 12.6 s | 59.4 s / 134.8 s |
| Cost, whole run | $0.034 (list price) | $0 |

The extension defaults to Gemini 3.8 Flash, which was overloaded on the day, so the benchmark
used 3.5 Flash-Lite.

## Run it

```bash
npm install
npm test                           # unit tests + a side panel walkthrough with a fake chrome.*
npm run build                      # typecheck + build into dist/
```

Load in Chrome: `chrome://extensions` → **Developer mode** → **Load unpacked** → `dist/`.

To rerun the benchmark, add `GEMINI_API_KEY` and `OPENROUTER_API_KEY` to `.env.local` (see
`.env.local.example`), then:

```bash
npm run bench                      # options: --repeats 1, --models gemini,openrouter, --tasks a,b
npm run bench -- --rescore         # re-check saved answers without calling a model
```

`GEMINI_MODEL` and `OPENROUTER_MODEL` choose the models.

## Layout

```
src/sidepanel/    panel UI; ai.ts and aiViews.ts hold the Gemini actions and Settings
src/lib/          pure logic: recipe parsing, units, shopping list, Gemini client, schemas
bench/            benchmark tasks, OpenRouter client, runner, raw results
docs/results.md   benchmark results
tests/            vitest
```

## Known limits

- Without schema.org data a page shows "No recipe found", unless you use ✨ Read with Gemini.
- Gemini's answers can be wrong: check quantities.
- Only the leading quantity scales, and there is no cups ↔ grams conversion.
- Allergens are matched by ingredient name, so they are a guide, not a guarantee.
