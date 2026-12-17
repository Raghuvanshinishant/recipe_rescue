# Gemini features — design

Date: 2026-12-17 · Status: draft for approval · Extension version at start: 0.4.0

## Intent

Recipe Rescue today does everything with rules over a page's schema.org `Recipe` JSON-LD. Eight
features need understanding the rules cannot give: reading a recipe from a photo or a page with no
structured data, helping when something goes wrong mid-cook, adapting a recipe for a diet or
another appliance, translating it, rewriting its method, finding allergens hidden in compound
ingredients, and tagging and searching the recipe box by meaning. These use the **Google Gemini
API with the user's own key**.

**Who it is for:** mostly the owner, for personal use. Setup can be a key pasted into settings; no
onboarding flow, no hosted backend, no billing. Polish for Chrome Web Store users is out of scope
(see Non-goals) but nothing here should block it later.

## Goals

1. **Read with Gemini** — a recipe from (a) a page with no JSON-LD, using the page's visible text,
   and (b) a photo: pasted or dropped into the panel, or right-clicked on a page.
2. **Something went wrong** — in cook mode, a fix for the current step from a quick-pick problem
   (too salty, too spicy, burning, too thick, too runny, split) or free text.
3. **Diet versions and swaps** — vegetarian, vegan, Jain, low-oil; or swap one ingredient I don't have.
4. **Equipment versions** — air fryer, pressure cooker, Instant Pot, oven, stovetop; times and
   temperatures rewritten so step timers follow.
5. **Translate** — Hindi and English as one-tap choices, plus any typed language.
6. **Tags and search by meaning** — tags suggested automatically on save (editable); box search
   matches by meaning, falling back to today's word search.
7. **Rewrite the method** — a "Before you start" prep list, and long steps split into short ones.
8. **Hidden allergens** — on request, check compound ingredients (curry paste, pesto, stock cubes)
   and add what is found to the allergen chips, marked as Gemini's.

## Non-goals

- A hosted backend, accounts, or paying for anyone else's usage.
- Chrome's built-in AI (Gemini Nano, Translator API). Considered and dropped — see Approaches.
- Streaming responses. Every call here is short; a spinner is enough.
- Chat or follow-up questions beyond the single "something went wrong" answer.
- Calorie estimates and cups → grams (on the roadmap, not in this round).
- Store listing, onboarding copy, free-tier education for strangers.

## Anti-goals (would make this a failure even if it works)

- **Anything sent without a button press.** The only automatic call is tagging/embedding on ☆ Save,
  and only when Gemini is switched on. Opening a page sends nothing.
- **A Gemini-made recipe that breaks the existing features.** Every result must land in the
  existing `Recipe` shape — plain ingredient lines with the quantity first, plain step text — so
  scaling, unit switching, timers, cook mode, copy, print, share and the shopping list work on it
  unchanged. A version that can't be scaled is a failed version.
- **The extension needing Gemini.** With Gemini off, no key, or offline, everything that works
  today works exactly as today, and the Gemini buttons say why they are unavailable.
- **Gemini's guesses presented as facts.** Allergens it finds are labelled as Gemini's and the
  existing disclaimer stays; swapped ingredients are marked so the change is visible.

## Constraints

- Chrome MV3 extension, TypeScript, Vite, Vitest + happy-dom; no runtime dependencies today and
  none needed here (plain `fetch`).
- The privacy promise ("nothing leaves your browser", README and demo end card) becomes
  "nothing leaves your browser unless you turn on Gemini". The Gemini host is an
  **optional** host permission, requested when Gemini is switched on, so the installed extension
  asks for nothing new until then.
- `npm test` must never need a key or network: Gemini is faked in tests like `chrome.*` is today.
- Logic stays in `src/lib/` as pure, Node-testable functions; the panel only wires it up.

## Approaches

| | How | Trade-off | |
|---|---|---|---|
| **A** | Side panel calls Gemini directly through one client in `src/lib/gemini.ts` | Closing the panel mid-request drops it; press again | **Chosen** |
| B | Requests run in the background service worker, results messaged back | Survives closing the panel, but more message plumbing and service-worker lifetime handling, for calls that all start with the panel open | Dropped |
| C | Chrome built-in AI (Nano, Translator) first, Gemini API as fallback | Two code paths per feature, Chrome-version and hardware gated, Nano too weak for swaps or photos; little gain when the owner has a free key anyway | Dropped |

The owner picked **A**: smallest, matches how the panel already works, and can move to B later if
dropped requests become annoying.

The provider is **Gemini** (owner's choice, replacing an earlier Claude plan). It has an
embeddings endpoint, which makes real search-by-meaning possible, and a free AI Studio key.

## Design

### 1. Groundwork

**Settings.** A ⚙ button in the tab bar opens a Settings view (a fourth `Tab`, `'settings'`):

- Gemini on/off switch. Turning it on calls `chrome.permissions.request` for the Gemini host
  (needs the click's user gesture); refusing leaves it off.
- API key field (password input) with **Test key** (one tiny call, shows ✓ or the error).
  Stored in `chrome.storage.local` under `gemini.settings` — never `storage.sync`.
- Text model and embedding model fields with defaults. Model names are not hard-coded in logic:
  Google renames and retires them. *Builder:* pick current defaults from Google's model list at
  build time (a fast Flash-class text model that accepts images, and the current text
  embedding model).
- One line explaining what is sent: the recipe (or page text, or photo) and your request, to
  Google, only when you press a ✨ button or save a recipe.

**Manifest.** Add `"optional_host_permissions": ["https://generativelanguage.googleapis.com/*"]`,
`"contextMenus"` (right-click on an image), and `"unlimitedStorage"` (embeddings; no install
warning).

**Client — `src/lib/gemini.ts`.** One function for structured text calls and one for embeddings:

- `generate<T>({ system, parts, schema, settings }) → T` — `POST
  …/v1beta/models/{model}:generateContent`, key in the `x-goog-api-key` header, JSON output
  constrained by a response schema (`responseMimeType: application/json` + schema). `parts` may
  include inline image data (base64 + mime type). Parses and validates the JSON; a malformed
  answer is an error, never half-applied.
- `embed(texts, settings) → number[][]` — the embeddings endpoint.
- `fetch` is injected so tests pass a fake.
- Errors are a small typed set the panel can word plainly: `no-key`, `off`, `permission`,
  `offline`, `quota` (HTTP 429: "Gemini's free limit — try again in a minute"), `bad-key`
  (400/403), `blocked` (safety), `bad-answer`, `other`.
- A 60-second timeout via `AbortController`; navigating away or pressing again aborts the old call.

**Prompts** live in `src/lib/prompts.ts`, one builder per feature, each returning
`{ system, parts, schema }`. Every recipe-producing prompt carries the same **line rules**:
quantity first as ASCII digits or vulgar fractions, then the unit as an English abbreviation the
existing parser knows (`g`, `kg`, `ml`, `l`, `tsp`, `tbsp`, `cup`, `oz`, `lb`), then the
ingredient; one ingredient per line; one action per step; times written as "N minutes"; oven
temperatures with °C or °F. These rules are what keep results scalable (anti-goal 2).

**Cache.** Results are cached in `chrome.storage.local` under `gemini.cache`, keyed by
recipe id + feature + arguments (e.g. `r…|diet|vegetarian`), capped at ~200 entries (oldest out).
Reopening a version or re-asking the same thing costs no call. "Something went wrong" answers are
not cached.

**Busy and error UI.** A pressed ✨ button shows a spinner and "Asking Gemini…" with Cancel; an
error replaces it with one plain sentence and, for `no-key`/`off`, a link to Settings.

### 2. Recipe model changes (`src/lib/recipe.ts`)

```ts
interface Recipe {
  // …existing fields…
  /** How it was read. Absent = JSON-LD (existing recipes and saved boxes stay valid). */
  origin?: 'jsonld' | 'page-text' | 'photo';
  /** Set on a Gemini-made version of another recipe. */
  variant?: {
    kind: 'diet' | 'swap' | 'equipment' | 'translate' | 'rewrite';
    label: string;           // "Vegetarian", "Air fryer", "हिन्दी", "Without cream"
    baseName: string;        // the original recipe's name
    baseId: string;          // the original's recipeId, to go back to it
  };
  /** Ingredient indexes Gemini changed, with what each replaced (for the − / + marks). */
  changed?: { index: number; was?: string }[];
  /** "Before you start" list from Rewrite the method. */
  prep?: string[];
}
```

- `recipeId` must give a version its own id: include `variant.kind` and `variant.label` in the
  key. A photo recipe has no `sourceUrl`, so its id comes from the name (existing fallback).
- `recipeFromGemini(json, base?)` maps the schema output into a `Recipe`, cleans text with the
  existing `cleanText`, drops empty lines, and rejects a result with no ingredients or no steps
  (`bad-answer`).

### 3. Versions — one pattern for diet, swap, equipment, translate, rewrite

A **"✨ Change"** menu on the card, next to the existing controls: Diet ▸ (Vegetarian, Vegan, Jain,
Low-oil), Swap an ingredient (tap ⇄ on a line, then optionally say what you have), Equipment ▸
(Air fryer, Pressure cooker, Instant Pot, Oven, Stovetop), Translate ▸ (हिन्दी, English, Other…),
Rewrite the method.

Each choice asks Gemini for a full recipe in the same schema and opens it as a **version**:

```
┌ 🌱 Vegetarian version · ↩ Original ┐
│ Butter Chicken → Butter Paneer       │
│ − 500 g chicken   + 400 g paneer     │
│   2 tbsp butter                      │
```

- A bar at the top names the version and has ↩ Original (back to the base recipe's view state,
  scale and ticks kept).
- Changed ingredient lines show what they replaced. Equipment and rewrite mark changed steps
  instead (a subtle left border).
- Scale, units, cook mode, timers, copy, print, share and shopping list work as on any recipe.
  The version keeps the current scale factor.
- ☆ Save stores it as its own box entry titled with its label ("Butter Paneer · Vegetarian");
  the box card shows "from *Butter Chicken*".
- Versions can be stacked (a vegetarian version, then translated): the base is always the recipe
  on screen.
- **Translate** keeps quantities and unit abbreviations untranslated at the start of each line
  (line rules), so scaling and units still work; ingredient names and steps are translated.
  - *Allergens:* `detectAllergens` only knows English and romanised names, so a translated
    version carries the base recipe's allergen hits across by line index (translation is
    one line to one line). The schema returns the same number of ingredient lines as the base;
    if the counts differ, the chips say "Allergens not checked for this language" instead of
    "none spotted".
  - *Timers:* `findTimerMinutes` only reads English. Every recipe-producing schema returns
    `timerMinutes: number[]` per step, stored as an optional `RecipeStep.timerMinutes`; timers
    use it when present and fall back to `findTimerMinutes` on the text. Step text is fully
    translated.
  - *Shopping list:* aisle grouping and merging stay English-only; a translated version's items
    land in "Other" and don't merge with English lines. Accepted as a known limit.
- **Rewrite** returns `prep` plus re-split steps; ingredients unchanged. Shown as a "Before you
  start" section above the method; cook mode shows the prep list as step 0.
- **Swap**: if the user says what they have ("I have yogurt, no cream"), it goes in the prompt.
  Gemini adjusts any steps the swap affects.

### 4. Read with Gemini (goal 1)

**Page text.** "No recipe found on this page." gains a **✨ Read with Gemini** button. It runs a
second injected function that returns `document.title`, `location.href`, the first `og:image`,
and `document.body.innerText` trimmed to ~40k characters. Gemini returns the recipe schema plus
`found: boolean`; `found: false` shows "Gemini didn't find a recipe on this page either." Result
has `origin: 'page-text'`; the card shows a small "Read by Gemini — check quantities" note.

**Photo.** The panel accepts an image by **paste** (⌘V anywhere in the panel) and by **dropping a
file** (from Finder). The empty states ("No recipe found", empty Page tab) say so. Images are
downscaled in the panel to ≤1600 px on the long side (JPEG) before sending. `origin: 'photo'`,
no `sourceUrl`; the photo itself is not kept.

**Where a photo recipe lives** (owner's decision). It opens in the Page tab with a
"📷 From photo · ✕" bar and is **pinned**: browser tab switches and page loads
(`tabs.onActivated` / `onUpdated` → `readActiveTab`) do not replace or clear it. It is cleared
only by ✕ or by clicking the toolbar icon (`REFRESH_MESSAGE`), which reads the active page as
today. ☆ Save works as on any recipe. The right-click route lands in the same pinned slot. A
page-text recipe is not pinned: it belongs to its page like a JSON-LD one.

**Right-click an image.** The background registers a context menu item on images, "Rescue recipe
from this image". On click it opens the side panel and hands the image to it.
*Risk:* the image usually lives on a CDN the extension has no permission to fetch, and a web
image dragged into the panel arrives as a URL, not a file. *Builder:* spike this first. Preferred:
the context-menu click grants `activeTab`; capture the visible tab (`chrome.tabs.captureVisibleTab`)
and crop to the image's on-screen rectangle found by an injected script. If that proves
unreliable, ship paste and file drop only, say so, and drop the `contextMenus` permission.

### 5. Something went wrong (goal 2)

In cook mode, under the current step, a **"Something went wrong?"** link opens chips — Too salty,
Too spicy, Burning / sticking, Too thick, Too runny, Split / curdled — and a short text box.
Gemini gets the recipe (as presented: current scale and units), the current step number and text,
and the problem; it returns `{ fix: string[] (2–4 short actions), avoidNextTime?: string }`.
Shown inline under the step; dismissed with ✕ or by moving to another step. Not cached, not saved.
Keyboard shortcuts in cook mode (← → Esc) are suspended while the text box has focus.

### 6. Tags and search by meaning (goal 6)

**On ☆ Save** (and on "+ Shopping list", which saves the recipe silently today), when Gemini is on, one call returns 3–6 suggested tags (cuisine, meal, main
ingredient, diet, effort — lowercase, from a short fixed vocabulary where possible) and the
recipe's embedding is computed from name + tags + ingredients. Suggested tags are merged with the
user's (user tags never removed); they are ordinary tags afterwards. Failures are silent apart
from a small "couldn't tag" note — saving never fails because of Gemini.

**Embeddings** are stored apart from recipes, in `gemini.embeddings` as
`{ [savedId]: { model, vector } }`. An embedding from another model than the current setting is
treated as missing. Settings has **Tag and index my saved recipes** to back-fill existing entries
(one call each, with progress and Cancel).

**Search.** Typing filters by words instantly, exactly as today, and sends nothing. Pressing
**Enter** (owner's decision — no send on a typing pause) with Gemini on and online embeds the
query and ranks recipes by cosine similarity; the placeholder says "Enter to search by meaning"
when Gemini is on. Results
that the word search did not already show appear under "Similar recipes" (top 8, above a
similarity threshold the builder tunes on a real box). Query embeddings are cached in memory for
the session.

### 7. Hidden allergens (goal 8)

Under the allergen chips, **✨ Check hidden allergens**. Gemini gets the ingredient lines and
returns, per line, allergens likely inside compound or branded ingredients
(`{ index, allergen: AllergenId, reason }`), limited to the existing 11 allergen ids. Hits are
merged into the chips with a ✨ mark and the reason on hover/tap ("pesto usually contains pine nuts
and parmesan"). The existing disclaimer stays and gains "Gemini's checks are guesses too." Cached
per recipe.

### 8. Testing

- `src/lib` pure functions with fixtures: request building, schema → `Recipe` mapping and
  rejection, line-rule compliance of fixture answers through `transformLine` (a translated and a
  swapped fixture must still scale), `recipeId` for versions, cache keys and eviction, cosine
  ranking and the merge with word search, allergen merge.
- `gemini.ts` against a fake `fetch`: success, 429, 400/403, malformed JSON, timeout, abort.
- Panel walkthrough (existing happy-dom harness + fake chrome, extended with `permissions` and a
  fake Gemini): turn Gemini on, read a no-JSON-LD page, make a vegetarian version, scale it, save
  it, go back to the original; a cook-mode fix; offline and no-key states.
- Manual check with a real key on a few real pages and photos before calling it done.

### 9. Docs

README: features, the changed privacy wording, settings, the new permissions and why each is
needed, and the "Read by Gemini" caveat. Known limits updated. Demo end card wording updated.

## Build order

1. Groundwork: settings, permission, client, prompts scaffolding, cache, errors.
2. Read with Gemini: page text, then paste/drop photo, then the right-click spike.
3. Something went wrong.
4. Versions pattern, with Diet + Swap as its first users.
5. Equipment, Translate, Rewrite (same pattern).
6. Hidden allergens.
7. Tags, embeddings, search by meaning, back-fill.
8. README and demo wording.

Each step ships working with tests green and the extension usable with Gemini off.

## Decided by the owner

- Gemini API, own key, for personal use.
- Approach A (panel calls Gemini directly).
- The feature behaviours in sections 3–7, as proposed and accepted on 2026-12-17.
- Search by meaning runs only on Enter; typing sends nothing.
- A photo recipe stays pinned in the Page tab until ✕ or a toolbar click.

## Calls made by the designer (open to change)

- Optional host permission requested at switch-on; key in `storage.local`.
- Model names configurable, not hard-coded.
- Structured JSON output for every recipe-producing call, with shared line rules.
- Versions get their own recipe id; stackable; keep the scale factor.
- Cache of results per recipe + feature; "something went wrong" not cached.
- No streaming.
- Embeddings stored separately, invalidated by model change; `unlimitedStorage`.
- Right-click image depends on a spike; fallback is paste and file drop only.
- Translated versions inherit the base's allergen hits by line index; timers come from a
  structured `timerMinutes` per step; translated shopping items group under "Other".
- "+ Shopping list" counts as saving for automatic tagging.

## Left to the builder

- Exact JSON schemas and prompt wording (within the line rules).
- Default model names at build time.
- Similarity threshold and the tag vocabulary.
- UI details: menu layout, spinner, exact copy.
