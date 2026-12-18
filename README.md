# Recipe Rescue

A Chrome extension that turns a cluttered recipe page into a clean card in the side panel:
ingredients and method only, servings you can scale, units you can switch, a step-by-step
cook mode, timers that ring even when the panel is closed, a recipe box, and a merged shopping
list you can send to WhatsApp.

## How it works

Most recipe sites publish the recipe as schema.org `Recipe` data in a
`<script type="application/ld+json">` block, for search engines. Recipe Rescue reads that
block instead of scraping the page, so it works the same on any site that publishes it.

- **Reads only when you ask.** The page is read when you click the toolbar icon
  (`activeTab`). The extension has no host permissions and makes no network requests unless
  you turn on Gemini (see below).

- **Scaling** changes the quantity at the start of each ingredient line: `1½ cups`,
  `2-3 cloves`, `1-1/2 cups`, `400g`.
- **Scale from one ingredient**: tap ⚖ next to an ingredient, enter how much you have
  ("300" g paneer), and the whole recipe scales to match.
- **Units**: Original, Metric or US. Volume converts to volume and weight to weight. Teaspoons
  and tablespoons stay as they are. Converted US amounts snap to the nearest ⅛. Oven
  temperatures in the method convert too (350°F → 180°C, rounded to dial steps).
- **Timers** appear for steps that mention a time ("bake for 25-30 minutes" → 25 min,
  "1 hour 30 minutes" → 90 min). They run on `chrome.alarms`, so they still notify you when
  the panel is closed or you are on another tab.
- **Cook mode**: one step at a time in large type, ← → to move, Esc to exit. Keeps the screen
  on (`chrome.power`) while you cook.
- **Copy** the recipe as Markdown (scaled and converted), or **Print** a clean sheet.
- **Calories and nutrition** when the page publishes them (schema.org `nutrition`): per
  serving as published, plus a total for the servings you have scaled to. kJ are read as kcal.
- **Allergen labels**: gluten, dairy, egg, peanuts, tree nuts, soy, sesame, fish, shellfish,
  mustard and celery, spotted from ingredient names, including Indian names (maida, ghee,
  kaju, til, rai). "Gluten?" marks ingredients that often carry it (oats, hing, stock cubes).
  Tap a label to highlight the ingredients behind it. Name matching is not a guarantee, and
  the panel says so.
- **Recipe box**: ☆ Save keeps the recipe on this computer (`chrome.storage.local`), with your
  own notes and #tags. Search covers names, notes, tags, sites and ingredients. Saved recipes
  open offline (photos need a connection).
- **Shopping list**: add saved recipes at the scale you are cooking. Ingredients merge across
  recipes (2 onions + 1 onion = 3 onions; 1 cup + 2 tbsp rice = 1⅛ cups), a range buys the top
  end, water is left out, and items are grouped by aisle. Ticks are remembered.
- **Share** a recipe or the shopping list with the system share sheet (macOS, Windows) or
  straight to WhatsApp, formatted for it.

| Permission | Why |
|---|---|
| `activeTab`, `scripting` | read the page when you click the icon |
| `storage` | timers, recipe box, settings, Gemini key and cache |
| `unlimitedStorage` | the recipe box plus the meaning vectors Gemini search keeps for each saved recipe |
| `alarms`, `notifications`, `offscreen` | timers that ring when the panel is closed |
| `power` | screen on in cook mode |
| `contextMenus` | right-click an image → "Rescue recipe from this image" |
| `https://generativelanguage.googleapis.com/*` (optional) | Gemini. Asked for only when you switch Gemini on; refuse and it stays off |

## Gemini (optional)

Off by default. Turn it on in ⚙ Settings: paste a free key from
[Google AI Studio](https://aistudio.google.com/apikey), switch **Use Gemini** on, and allow the
Gemini host when Chrome asks. **Test key** checks it. The key is kept in `chrome.storage.local`
on this computer. Settings has two model dropdowns (defaults `gemini-3.8-flash` and
`gemini-embedding-2`), filled from Gemini's list of the models your key can use, newest first.
**Other…** turns either one into a text box for a model the list leaves out; if the list can't
be loaded, both are text boxes.

What it adds:

- **Read with Gemini**: on a page with no recipe data, a ✨ button reads the page's text.
- **Photo recipes**: paste (⌘V) or drop a photo of a recipe into the panel, or right-click an
  image on a page. It opens in the Page tab and stays until you press ✕ or click the toolbar icon.
- **Something went wrong?** In cook mode: pick Too salty, Too spicy, Burning / sticking, Too thick, Too
  runny or Split / curdled, or describe it, and get a few quick fixes for the current step.
- **Diet versions**: Vegetarian, Vegan, Jain, Low-oil.
- **Swap an ingredient**: tap ⇄ beside a line, optionally say what you have instead.
- **Equipment versions**: Air fryer, Pressure cooker, Instant Pot, Oven, Stovetop, with times
  and temperatures rewritten.
- **Translate**: हिन्दी, English, or any language you type.
- **Rewrite the method**: a "Before you start" prep list and long steps split into short ones.
- **Hidden allergens**: ✨ Check hidden allergens looks inside things like pesto, curry paste and
  stock cubes. Its finds are marked ✨ and are guesses.
- **Tags and search by meaning**: saving suggests tags; press Enter in the box search to also
  find recipes by meaning. **Tag and index my saved recipes** in Settings back-fills old ones.

**Streaming and checked answers.** Answers stream in: the bar under *Asking Gemini…* shows the
recipe name, how many ingredients and steps have arrived and the line being written. Every
answer must be JSON that matches the feature's schema (`src/lib/prompts.ts`). Gemini is asked
for that schema as structured output, and the panel validates each answer itself. If an
answer fails, the panel sends the validation errors back and asks once more; a second bad
answer shows *Gemini's answer didn't make sense*.

Changed recipes open as a version with a ↩ Original button. Scaling, units, timers, cook mode,
copy, print, share, the shopping list and ☆ Save all work on them.

**What is sent, and when.** The recipe (or the page's text, or your photo) and what you asked
go to Google, only when you press a ✨ button, add a photo (paste, drop or right-click), press
Enter to search by meaning, run **Tag and index my saved recipes**, or save a recipe. Opening a
page sends nothing.
Page text is cut to 40,000 characters and photos are shrunk before sending. With Gemini off, no
key, or offline, everything else works as before.

## Develop

```bash
npm install
npm test            # unit tests + a side panel walkthrough in happy-dom with a fake chrome.*
npm run build       # typecheck + build into dist/
npm run dev         # rebuild on change
```

### Benchmark: Gemini vs an OpenRouter model

`npm run bench` runs 12 baseline tasks (`bench/tasks.ts`), built with the panel's own prompt
builders, on a Gemini model and an OpenRouter model. It records success, valid-JSON rate (first
answer and after the retry), latency (total and time to first streamed text), tokens and cost.
It writes the table to [`docs/results.md`](docs/results.md) and the raw rows to
`bench/results/latest.json`.

Results from 18 Dec 2026, 12 tasks × 3 runs per model (full table in [`docs/results.md`](docs/results.md)):

|  | Gemini 3.5 Flash-Lite | Nemotron 3.5 Super VL (free, OpenRouter) |
| --- | --- | --- |
| Success | 94% (34/36) | 75% (27/36) |
| Valid JSON, first answer | 75% (27/36) | 81% (29/36) |
| Valid JSON, after one retry | 94% (34/36) | 81% (29/36) |
| Latency, median / p95 | 5.1 s / 12.6 s | 59.4 s / 134.8 s |
| Cost, whole run | $0.034 (list price) | $0 |

The extension itself defaults to Gemini 3.8 Flash, which was overloaded on the day of the run,
so the benchmark used 3.5 Flash-Lite.

```bash
cp .env.local.example .env.local   # then add GEMINI_API_KEY and OPENROUTER_API_KEY; git ignores it
npm run bench                       # 3 repeats per task; --repeats 1, --models openrouter, --tasks a,b
npm run bench -- --rescore          # re-apply the task checks to saved answers, no model calls
```

`GEMINI_MODEL` and `OPENROUTER_MODEL` choose the models (defaults `gemini-3.8-flash` and
`google/gemma-4-26b-a4b-it`). The OpenRouter model is used only here (`bench/openrouter.ts`),
with the same schema as structured output, and the same validation and retry as the extension,
so it must support structured outputs. A run that hits a daily limit keeps what it finished and
says where it stopped.

Load it in Chrome: `chrome://extensions` → turn on **Developer mode** → **Load unpacked** →
choose `dist/`. After a rebuild, press the reload icon on the extension's card.

## Layout

```
public/manifest.json      MV3 manifest (copied to dist/)
sidepanel.html            side panel page
src/background.ts         opens the panel; turns fired timer alarms into notifications
src/sidepanel/            panel UI: main.ts (state, actions), views.ts (card + cook mode),
                          boxViews.ts (tabs, recipe box, shopping list)
  ai.ts, aiViews.ts       Gemini actions (busy, cancel, errors) and their views, incl. Settings
  image.ts                photo paste/drop, downscaling, cropping a right-clicked image
offscreen.html, src/offscreen/  plays the timer alarm
print.html, src/print/    clean print sheet
scripts/make_icons.py     draws public/icons/*.png (no image library needed)
src/lib/                  pure logic, tested in Node
  jsonld.ts               find the Recipe in JSON-LD (@graph, arrays, mainEntity)
  recipe.ts               normalise into one Recipe shape
  quantity.ts             parse and format quantities
  units.ts                scale + convert an ingredient line
  duration.ts, timers.ts  ISO 8601 times, step timers
  temperature.ts          °F ↔ °C in step text
  scale.ts                scale from "I have 300 g"
  present.ts              scaled + converted view, shared by panel, copy and print
  allergens.ts            allergen labels from ingredient names
  nutrition.ts            schema.org nutrition → kcal, grams, mg
  boxModel.ts, boxStore.ts  recipe box: ids, search, tags; chrome.storage.local
  shopping.ts             merge ingredients, aisles, list text
  share.ts                share sheet, WhatsApp text
  timerStore.ts           timers in chrome.storage.session + chrome.alarms
  gemini.ts               Gemini client: streamed generate with validate + one retry, embed, typed errors
  schema.ts               validate an answer against its schema; JSON Schema for the benchmark; partial JSON for the preview
  geminiStore.ts          Gemini settings, result cache, embeddings (chrome.storage.local)
  prompts.ts              one prompt + schema builder per Gemini feature
  geminiRecipe.ts         Gemini's answer → the Recipe shape
  semantic.ts             cosine ranking for search by meaning
tests/                    vitest, with hand-written fixtures
bench/                    two-model benchmark: tasks, OpenRouter client, runner, raw results
docs/results.md           benchmark results table (written by npm run bench)
docs/design/              design notes, e.g. the Gemini features design
```

## Known limits

- Pages without JSON-LD recipe data show "No recipe found" unless you use Read with Gemini.
- Gemini-read recipes can be wrong: check quantities.
- A translated version's shopping items aren't grouped by aisle, and don't merge with English ones.
- Only the leading quantity is scaled: in `2 (14 oz) cans`, the 14 stays.
- No cups ↔ grams: that needs each ingredient's density.
- Calories only when the page publishes them; there is no estimate from ingredients.
- Shopping list merging is by name: "toor dal" and "arhar dal" stay separate, and volume
  and weight of the same thing are listed side by side ("1 cup + 200 g flour").
- Allergens are matched by name: "2 tbsp curry paste" or "1 cup store-bought pesto" can hide
  allergens the name doesn't show, unless you run ✨ Check hidden allergens. Sulphites and lupin
  are not covered.

## Roadmap

- **v1.1**: store listing, screenshots, privacy policy page.
- **v2 (built, with Gemini and your own key)**: see "Gemini (optional)" above.
- **Still open**: calorie estimates for pages that publish none, and cups → grams for a
  specific ingredient.
