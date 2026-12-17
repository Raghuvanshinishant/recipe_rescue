# Gemini Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add eight Gemini-powered features (bring your own key) to the Recipe Rescue side panel without changing how it behaves with Gemini off.

**Architecture:** The side panel calls the Gemini REST API directly through one client in `src/lib/gemini.ts`. Every recipe-producing call returns JSON constrained by a schema, mapped by `src/lib/geminiRecipe.ts` into the existing `Recipe` shape, so scaling, units, timers, cook mode, copy, print and the shopping list work unchanged. Panel wiring for Gemini lives in two new side-panel modules (`ai.ts` state/actions, `aiViews.ts` rendering) so `main.ts` only gains hooks.

**Tech Stack:** TypeScript 7, Vite 8, Vitest 5 + happy-dom, Chrome MV3, plain `fetch` (no new dependencies).

**Spec:** `docs/superpowers/specs/2026-12-17-gemini-features-design.md` — read it before Task 1; this plan argues from it and does not repeat its reasons.

## Global Constraints

- No runtime dependencies. No network call without a button press, except tagging + embedding on ☆ Save / "+ Shopping list" when Gemini is on.
- With Gemini off, no key, or offline, every existing test passes unchanged and every existing feature behaves as today.
- `npm test` never touches the network: Gemini is faked by stubbing `globalThis.fetch`.
- Gemini host permission is **optional**: `"optional_host_permissions": ["https://generativelanguage.googleapis.com/*"]`, requested on switch-on.
- API key in `chrome.storage.local` only (never `storage.sync`), trimmed of whitespace on save.
- Page text is trimmed to 40,000 characters; photos downscaled to ≤1600 px long side, JPEG, before sending.
- Request timeout 60 s. Result cache capped at 200 entries, oldest evicted.
- All page- or Gemini-supplied text reaches the DOM through `el()` / `textContent`, never `innerHTML` (see `src/sidepanel/dom.ts`).
- Model names are settings, not literals in logic. Defaults are two constants in `src/lib/gemini.ts`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- After every task: `npm test` and `npm run build` both pass.

## Review Focus

1. **A late answer for a recipe no longer on screen** (you switched page, went back to the original, or pressed again) must be dropped, not shown on whatever is on screen now. → test in Task 4.
2. **Gemini writes numbers in Devanagari or words** (`२ कप`, "two cups") on a Hindi version: Devanagari digits must be normalised to ASCII so the line still scales. → test in Task 5.
3. **A key pasted with a trailing newline or spaces** must work. → test in Task 3.
4. **Back-fill hits the free-tier limit halfway**: stop at the first `quota` error, keep what was indexed, say how many are done. → test in Task 12.
5. **A version opened from the recipe box whose original isn't saved**: it opens, shows "from *X*", and shows no ↩ Original button rather than a broken one. → test in Task 9.

---

## File map

| File | Responsibility |
|---|---|
| `src/lib/recipe.ts` (modify) | `Recipe`/`RecipeStep` gain optional Gemini fields |
| `src/lib/boxModel.ts` (modify) | `idOf(recipe)`, `displayName(recipe)` for versions |
| `src/lib/timers.ts` (modify) | `stepTimerMinutes(step)` prefers structured minutes |
| `src/lib/allergens.ts` (modify) | `allergensOf(recipe)`, `mergeHiddenAllergens` |
| `src/lib/gemini.ts` (new) | REST client, `GeminiError`, settings type, error copy |
| `src/lib/geminiStore.ts` (new) | settings, result cache, embeddings in `chrome.storage.local` |
| `src/lib/prompts.ts` (new) | one prompt builder + JSON schema per feature |
| `src/lib/geminiRecipe.ts` (new) | Gemini JSON → `Recipe`; version building |
| `src/lib/semantic.ts` (new) | embedding text, vector encode/decode, cosine ranking |
| `src/sidepanel/ai.ts` (new) | Gemini settings state, busy/error state, `runAi`, feature actions |
| `src/sidepanel/aiViews.ts` (new) | settings view, busy bar, change menu, version bar, fix box, read buttons |
| `src/sidepanel/image.ts` (new) | file/crop → `{ mimeType, data }` base64 JPEG |
| `src/sidepanel/main.ts`, `views.ts`, `boxViews.ts` (modify) | hooks only |
| `src/background.ts`, `public/manifest.json` (modify) | permissions; right-click menu (Task 7) |
| `tests/helpers/fakeChrome.ts` (modify) | `permissions`, `contextMenus` fakes |
| `tests/helpers/fakeGemini.ts` (new) | queue of canned Gemini responses on `globalThis.fetch` |
| `tests/gemini*.test.ts`, `tests/semantic.test.ts`, `tests/aiPanel.test.ts` (new) | per task below |

---

### Task 1: Recipe model, version ids, structured timers, allergens of a recipe

**Files:**
- Modify: `src/lib/recipe.ts:6-28`, `src/lib/boxModel.ts`, `src/lib/timers.ts`, `src/lib/allergens.ts`, `src/lib/present.ts:62`, `src/print/main.ts:31`, `src/lib/boxStore.ts:19`, `src/sidepanel/main.ts` (every `recipeId(x.sourceUrl, x.name)` → `idOf(x)`), `src/sidepanel/views.ts:360` (`timerButtons`)
- Test: `tests/geminiModel.test.ts`

**Interfaces:**
- Produces:
```ts
// recipe.ts
export type VariantKind = 'diet' | 'swap' | 'equipment' | 'translate' | 'rewrite';
export interface Variant { kind: VariantKind; label: string; baseName: string; baseId: string }
export interface RecipeStep { section?: string; text: string; timerMinutes?: number[]; changed?: boolean }
export interface Recipe { /* existing */ origin?: 'jsonld' | 'page-text' | 'photo'; variant?: Variant;
  changed?: { index: number; was?: string }[]; prep?: string[];
  /** Set on translated versions: the base's hits carried by line index. */ allergens?: AllergenHit[];
  /** True when a translated version's line count differs from its base. */ allergensUnchecked?: boolean }
// boxModel.ts
export function idOf(recipe: Recipe): string        // = recipeId(sourceUrl, name) when no variant (unchanged ids)
export function displayName(recipe: Recipe): string // "Butter Paneer · Vegetarian" for a version, else name
// timers.ts
export function stepTimerMinutes(step: RecipeStep): number[] // step.timerMinutes ?? findTimerMinutes(step.text)
// allergens.ts
export interface AllergenHit { /* existing */ source?: 'gemini'; reasons?: Record<number, string> }
export function allergensOf(recipe: Recipe): AllergenHit[] // recipe.allergens ?? detectAllergens(recipe.ingredients)
```

- [ ] **Step 1: Write the failing tests** in `tests/geminiModel.test.ts`:
  - `idOf keeps existing ids`: for `{ sourceUrl: 'https://example.com/dal', name: 'Dal' }`, `idOf(r) === recipeId('https://example.com/dal', 'Dal')`.
  - `idOf gives each version its own id`: same base with `variant: { kind: 'diet', label: 'Vegan', … }` and `{ kind: 'diet', label: 'Jain', … }` → three distinct ids. Implementation: `variant ? recipeId(undefined, `${recipeId(sourceUrl, name)}#${variant.kind}:${variant.label}`) : recipeId(sourceUrl, name)`. Do not append to the URL: `recipeId` ignores URL fragments, so a `#…` on the URL would give the version its base's id.
  - `displayName`: `{ name: 'Butter Paneer', variant: { label: 'Vegetarian', … } }` → `'Butter Paneer · Vegetarian'`; no variant → name.
  - `stepTimerMinutes prefers structured minutes`: `{ text: '25 मिनट पकाएँ', timerMinutes: [25] }` → `[25]`; `{ text: 'bake 25 minutes' }` → `[25]`.
  - `allergensOf uses the carried hits`: recipe with `allergens: [dairyHit]` and Hindi ingredients → `[dairyHit]`; without → same as `detectAllergens`.
- [ ] **Step 2: Run** `npx vitest run tests/geminiModel.test.ts` — expect FAIL (missing exports).
- [ ] **Step 3: Implement** the interfaces above. Replace `detectAllergens(recipe.ingredients)` with `allergensOf(recipe)` in `present.ts` and `print/main.ts`; `newView` in `main.ts` uses `allergensOf(recipe)`. `timerButtons(s, a, stepIndex, step: RecipeStep)` uses `stepTimerMinutes(step)` (both call sites pass the step). Replace every `recipeId(r.sourceUrl, r.name)` call with `idOf(r)` (`main.ts` `savedFor`, `onBoxChanged`; `boxStore.saveRecipe`). Box list (`boxViews.renderBoxItem`) shows `displayName(item.recipe)` and, for a version, a `from <baseName>` line (class `muted small`).
- [ ] **Step 4: Run** `npm test && npm run build` — all 201 existing tests plus the new ones pass.
- [ ] **Step 5: Commit** `git commit -m "Recipe model: versions, structured step timers, carried allergens"`

---

### Task 2: Gemini client

**Files:**
- Create: `src/lib/gemini.ts`, `tests/helpers/fakeGemini.ts`
- Test: `tests/gemini.test.ts`

**Interfaces:**
- Produces:
```ts
export const DEFAULT_TEXT_MODEL: string;   // set from https://ai.google.dev/gemini-api/docs/models at build time:
export const DEFAULT_EMBED_MODEL: string;  // a current Flash-class model that accepts images; the current text embedding model
export interface GeminiSettings { enabled: boolean; apiKey: string; textModel: string; embedModel: string }
export type GeminiErrorCode = 'no-key' | 'off' | 'permission' | 'offline' | 'quota' | 'bad-key'
  | 'blocked' | 'bad-answer' | 'timeout' | 'aborted' | 'other';
export class GeminiError extends Error { constructor(public code: GeminiErrorCode, detail?: string) }
export function errorMessage(code: GeminiErrorCode): string;
export type Part = { text: string } | { inlineData: { mimeType: string; data: string } };
export interface GenerateRequest { system: string; parts: Part[]; schema: object }
export function generate<T>(req: GenerateRequest, settings: GeminiSettings,
  opts?: { signal?: AbortSignal; fetchImpl?: typeof fetch }): Promise<T>;
export function embed(texts: string[], settings: GeminiSettings,
  opts?: { signal?: AbortSignal; fetchImpl?: typeof fetch }): Promise<number[][]>;
export function testKey(settings: GeminiSettings, fetchImpl?: typeof fetch): Promise<void>; // GET models/{textModel}
// tests/helpers/fakeGemini.ts
export function installFakeGemini(): { reply(json: unknown): void; replyStatus(status: number, body?: unknown): void;
  replyEmbeddings(vectors: number[][]): void; calls: Array<{ url: string; body: any }> };
```
- REST shape (verify field names against Google's current REST reference when implementing): `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`, header `x-goog-api-key`, body `{ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', responseSchema: schema } }`; answer text at `candidates[0].content.parts[0].text`, JSON-parsed. Embeddings: `POST …/models/{embedModel}:batchEmbedContents`, body `{ requests: texts.map(t => ({ model: 'models/' + embedModel, content: { parts: [{ text: t }] } })) }` → `embeddings[i].values`.

- [ ] **Step 1: Write the failing tests** (`tests/gemini.test.ts`, using `installFakeGemini`):
  - `sends the key in a header, not the URL`: one call; `calls[0].url` has no `key=`; header `x-goog-api-key` is the key.
  - `returns the parsed JSON` for `reply({ name: 'Dal' })`.
  - `refuses before calling`: `enabled: false` → `GeminiError('off')`; empty key → `'no-key'`; zero fetch calls.
  - status mapping: 429 → `quota`; 400 with `API_KEY_INVALID` and 403 → `bad-key`; 500 → `other`; `fetch` rejecting with `TypeError` → `offline`.
  - `blocked`: response with `promptFeedback.blockReason` or `finishReason: 'SAFETY'` → `blocked`.
  - `bad-answer`: answer text `'not json'` → `bad-answer`.
  - `timeout`: with fake timers, no response for 60,000 ms → `timeout`.
  - `aborted`: caller's signal aborted → `aborted`.
  - `embed` returns vectors in input order.
  - `errorMessage('quota') === "Gemini's free limit — try again in a minute."` and one assertion per code against this copy:
    `no-key` "Add your Gemini API key in Settings." · `off` "Gemini is off. Turn it on in Settings." · `permission` "Chrome hasn't allowed Recipe Rescue to reach Gemini. Turn Gemini on again in Settings." · `offline` "You're offline. Gemini needs a connection." · `bad-key` "Gemini didn't accept the API key. Check it in Settings." · `blocked` "Gemini declined to answer this one." · `bad-answer` "Gemini's answer didn't make sense. Try again." · `timeout` "Gemini didn't answer in time. Try again." · `aborted` "" · `other` "Something went wrong talking to Gemini."
- [ ] **Step 2: Run** `npx vitest run tests/gemini.test.ts` — FAIL.
- [ ] **Step 3: Implement** `src/lib/gemini.ts`. Combine the caller's signal and a 60 s timer with `AbortSignal.any`. `fetchImpl` defaults to `globalThis.fetch` read at call time (so tests can stub it).
- [ ] **Step 4: Run** `npm test` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Gemini client with typed errors"`

---

### Task 3: Settings, cache and embedding storage

**Files:**
- Create: `src/lib/geminiStore.ts`
- Test: `tests/geminiStore.test.ts` (uses `installFakeChrome([], '')` for `chrome.storage.local`)

**Interfaces:**
- Consumes: `GeminiSettings`, `DEFAULT_*` (Task 2).
- Produces:
```ts
export const SETTINGS_KEY = 'gemini.settings', CACHE_KEY = 'gemini.cache', EMBEDDINGS_KEY = 'gemini.embeddings';
export async function loadSettings(): Promise<GeminiSettings>;          // defaults: enabled false, key '', default models
export async function saveSettings(patch: Partial<GeminiSettings>): Promise<GeminiSettings>; // trims apiKey and model names
export function cacheKey(recipeId: string, feature: string, arg?: string): string; // `${recipeId}|${feature}|${arg ?? ''}`
export async function cacheGet<T>(key: string): Promise<T | undefined>;
export async function cachePut(key: string, value: unknown): Promise<void>; // evicts oldest beyond 200
export async function loadEmbeddings(model: string): Promise<Map<string, Float32Array>>; // other models' entries skipped
export async function putEmbedding(id: string, model: string, vector: number[]): Promise<void>;
export async function removeEmbedding(id: string): Promise<void>;
```
- Embeddings are stored as `{ [id]: { model, v: base64(Float32Array bytes) } }` — strings, not number arrays, because `loadBox` reads all of `storage.local` on every box change. Encode/decode helpers live in `src/lib/semantic.ts` (create the file now with just `encodeVector(v: number[]): string` and `decodeVector(s: string): Float32Array`).

- [ ] **Step 1: Write the failing tests:** defaults; `saveSettings({ apiKey: '  AIza-abc\n' })` → stored `'AIza-abc'`; cache round-trip; 201st `cachePut` evicts the oldest; `loadEmbeddings('m2')` skips an `m1` entry; `decodeVector(encodeVector([0.5, -1]))` equals `[0.5, -1]`; `removeSaved` (existing) also triggers `removeEmbedding` — add that call to `boxStore.removeSaved`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Gemini settings, result cache and embedding storage"`

---

### Task 4: Settings view, permission, busy/error state, stale-answer guard

**Files:**
- Modify: `public/manifest.json` (add `optional_host_permissions` as in Global Constraints, `"unlimitedStorage"`), `src/sidepanel/boxViews.ts` (`Tab` gains `'settings'`; nav gets a `⚙` button, `aria-label="Settings"`), `src/sidepanel/main.ts` (render settings tab; render busy bar above the body), `src/sidepanel/styles.css`, `tests/helpers/fakeChrome.ts` (add `permissions: { request: vi.fn(async () => true), contains: vi.fn(async () => true) }`)
- Create: `src/sidepanel/ai.ts`, `src/sidepanel/aiViews.ts`
- Test: `tests/aiPanel.test.ts` (new happy-dom walkthrough, same structure as `tests/panel.test.ts`; its own module instance)

**Interfaces:**
- Consumes: Tasks 2–3.
- Produces (`ai.ts`):
```ts
export interface AiState { settings: GeminiSettings; busy?: { label: string; token: number }; error?: string; keyStatus?: string }
export const ai: AiState;
export async function initAi(onChange: () => void): Promise<void>;     // loads settings, stores the re-render callback
export function aiReady(): boolean;                                      // enabled && apiKey !== ''
/** Runs one Gemini job. A newer runAi or cancelAi() aborts the older; its result is discarded.
 *  `stillValid` is checked after the await: false → result dropped silently. */
export async function runAi<T>(label: string, job: (signal: AbortSignal) => Promise<T>,
  stillValid: () => boolean): Promise<T | undefined>;
export function cancelAi(): void;
export async function setEnabled(on: boolean): Promise<void>;          // on → chrome.permissions.request (from the click)
export async function setKey(key: string): Promise<void>;
export async function setModels(text: string, embed: string): Promise<void>;
export async function checkKey(): Promise<void>;                        // sets keyStatus '✓ Key works' or errorMessage
```
- `aiViews.ts`: `renderSettings(ai, handlers): Node[]`, `renderBusy(ai, cancel): HTMLElement | null` ("Asking Gemini… · Cancel" with the job label; or the error sentence with a "Settings" link button when the error code is `no-key`/`off`/`bad-key`/`permission`).
- Settings copy (exact): heading "Settings"; switch label "Use Gemini"; key field label "Gemini API key" with link text "Get a free key" → `https://aistudio.google.com/apikey` (opened with `chrome.tabs.create`); button "Test key"; fields "Text model", "Embedding model"; note "When Gemini is on, the recipe (or the page's text, or your photo) and what you asked are sent to Google — only when you press a ✨ button or save a recipe. Your key stays on this computer."

- [ ] **Step 1: Write the failing tests** in `tests/aiPanel.test.ts`:
  - `opens settings from the ⚙ tab and turns Gemini on`: click ⚙, tick "Use Gemini" → `chrome.permissions.request` called with `{ origins: ['https://generativelanguage.googleapis.com/*'] }`; stored settings `enabled: true`.
  - `permission refused leaves Gemini off`: `request` resolves `false` → switch unticked, `enabled: false`.
  - `Test key shows ✓` after a fake 200; shows the bad-key sentence after a fake 403.
  - `a second job aborts the first`: start `runAi` twice with never-resolving fake fetches; first call's signal is aborted.
  - Review Focus 1 — `a late answer for another recipe is dropped`: start a job whose `stillValid` closes over the current `pageView`; fire `chrome.tabs.onUpdated` with a new page URL (fake `executeScript` returns a different recipe); resolve the fetch; the new recipe is on screen and nothing from the answer is.
- [ ] **Step 2: Run** `npx vitest run tests/aiPanel.test.ts` — FAIL.
- [ ] **Step 3: Implement.** `runAi` keeps a module counter; each call increments it and aborts the previous `AbortController`. After the job resolves, return `undefined` if the counter moved or `stillValid()` is false. `GeminiError('aborted')` sets no error text. Other errors set `ai.error = errorMessage(code)`. `main.ts` calls `initAi(render)` alongside its existing start-up `Promise.all`.
- [ ] **Step 4: Run** `npm test && npm run build` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Gemini settings tab, permission request and busy state"`

---

### Task 5: Read a page with no recipe data

**Files:**
- Create: `src/lib/prompts.ts`, `src/lib/geminiRecipe.ts`
- Modify: `src/sidepanel/main.ts` (`readActiveTab`: store `noRecipeTabId`; empty state renders a "✨ Read with Gemini" button when `pageMessage` is the no-recipe one), `src/sidepanel/ai.ts`, `src/sidepanel/views.ts` (`renderHeader`: "Read by Gemini — check quantities" note, class `hint`, when `recipe.origin` is `page-text` or `photo`)
- Test: `tests/geminiRecipe.test.ts`, `tests/aiPanel.test.ts`

**Interfaces:**
- Produces:
```ts
// prompts.ts
export const LINE_RULES: string;   // exact text below, included in every recipe-producing system prompt
export const RECIPE_SCHEMA: object; // GeminiRecipe as a responseSchema
export interface GeminiRecipe { found?: boolean; name: string; servings?: number; yieldText?: string;
  prepMinutes?: number; cookMinutes?: number; totalMinutes?: number;
  ingredients: { text: string; changed?: boolean; was?: string }[];
  steps: { section?: string; text: string; timerMinutes?: number[]; changed?: boolean }[]; prep?: string[] }
export function pageTextPrompt(page: { title: string; url: string; text: string }): GenerateRequest;
export function trimPageText(text: string): string; // collapse blank runs, cut to 40,000 chars
// geminiRecipe.ts
export function recipeFromGemini(g: GeminiRecipe, opts: { origin?: Recipe['origin']; sourceUrl?: string;
  image?: string; base?: Recipe; variant?: Variant }): Recipe; // throws GeminiError('bad-answer') when no ingredients or no steps
export function normaliseDigits(s: string): string; // Devanagari ०–९ → 0–9 (extend to other Indic digit blocks if cheap)
// ai.ts
export async function readPageWithGemini(): Promise<void>;
```
- `LINE_RULES` (exact copy):
```
Write every ingredient as one line: the quantity first, in digits or a fraction like 1/2 or ½, then the unit as one of g, kg, ml, l, tsp, tbsp, cup, oz, lb, then the ingredient. Leave out the quantity only when the recipe gives none ("salt to taste").
Write one action per step.
Write times as a number of minutes or hours, and also give each step's timer lengths in minutes in timerMinutes.
Write oven temperatures with °C or °F.
Use only what the source says. Do not invent ingredients, quantities or steps.
```
- Second injected function in `main.ts`, self-contained (Chrome serialises it): returns `{ url: location.href, title: document.title, text: document.body?.innerText ?? '', image: document.querySelector('meta[property="og:image"]')?.getAttribute('content') ?? undefined }`.

- [ ] **Step 1: Write the failing tests:**
  - `recipeFromGemini maps a full answer` (fixture with sections and timerMinutes) → `Recipe` with `origin: 'page-text'`, steps keep `section` and `timerMinutes`.
  - `rejects an empty answer`: no ingredients → throws `GeminiError` with code `bad-answer`.
  - Review Focus 2 — `normalises Devanagari digits so the line scales`: `{ text: '२ cup प्याज़' }` → ingredient `'2 cup प्याज़'`, and `transformLine(that, 2, 'original')` starts with `'4 cups'`.
  - `trimPageText` cuts a 50,000-char string to 40,000.
  - `prompts carry the line rules`: `pageTextPrompt(...).system` contains `LINE_RULES`.
  - Panel: on a page with no JSON-LD, Gemini on, click "✨ Read with Gemini" → fake answer's recipe name is the `h1`, "Read by Gemini — check quantities" shown, `+` scales it. With `found: false` → "Gemini didn't find a recipe on this page either." With Gemini off the button is still shown and pressing it shows "Gemini is off. Turn it on in Settings." with a Settings link.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** `readPageWithGemini` uses `runAi('Reading the page', …, () => lastUrl === urlAtStart)`, sets `pageView = newView(recipe, 'page')`.
- [ ] **Step 4: Run** `npm test && npm run build` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Read with Gemini for pages without recipe data"`

---

### Task 6: Recipes from a photo (paste and file drop), pinned in the Page tab

**Files:**
- Create: `src/sidepanel/image.ts`
- Modify: `src/lib/prompts.ts` (`photoPrompt`), `src/sidepanel/main.ts` (`pinned` flag; paste/drop listeners; `readActiveTab` returns early when `pinned`, except when called from `REFRESH_MESSAGE`), `src/sidepanel/aiViews.ts` (`renderPinnedBar`), empty-state copy
- Test: `tests/aiPanel.test.ts`, `tests/geminiRecipe.test.ts`

**Interfaces:**
- Produces:
```ts
// image.ts
export async function fileToImagePart(file: Blob): Promise<{ mimeType: string; data: string }>;
// ≤1600 px long side via createImageBitmap + OffscreenCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
// when createImageBitmap is undefined (tests), sends the file's own bytes and type.
// prompts.ts
export function photoPrompt(image: { mimeType: string; data: string }): GenerateRequest;
// ai.ts
export async function readPhotoWithGemini(file: Blob): Promise<void>;
```
- Pinned bar copy: "📷 From photo" and a "✕" button (`aria-label="Close photo recipe"`). Empty-state addition when Gemini is on: "Or paste (⌘V) or drop a photo of a recipe here."
- Only image MIME types are accepted; anything else shows "That isn't an image." in the busy/error bar.

- [ ] **Step 1: Write the failing tests:**
  - `a pasted image becomes a pinned recipe`: dispatch a `paste` event whose `clipboardData.files` holds a `File(['x'], 'r.png', { type: 'image/png' })`; fake answer → recipe shown with "📷 From photo"; request part has `inlineData.mimeType === 'image/png'`.
  - `tab switches keep it`: fire `tabs.onActivated` → still shown. `REFRESH_MESSAGE` → page recipe replaces it. ✕ → page recipe or no-recipe message.
  - `a dropped PDF is refused` with "That isn't an image." and no fetch.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Paste/drop listeners on `document`; `dragover` `preventDefault` so drop fires. `origin: 'photo'`, no `sourceUrl`.
- [ ] **Step 4: Run** `npm test && npm run build` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Recipes from a pasted or dropped photo"`

---

### Task 7: Right-click an image (spike, then keep or drop)

**Files:**
- Modify: `public/manifest.json` (`"contextMenus"`), `src/background.ts`, `src/lib/messages.ts` (`PENDING_IMAGE_KEY = 'pendingImage'`), `src/sidepanel/main.ts`, `src/sidepanel/image.ts` (`cropToPart`)

**Interfaces:**
- Produces: background writes `chrome.storage.session` `pendingImage: { dataUrl: string; rect: { x: number; y: number; width: number; height: number }; dpr: number }`; panel listens to `storage.session.onChanged`, crops with `cropToPart(dataUrl, rect, dpr)`, removes the key, then runs `readPhotoWithGemini`.

- [ ] **Step 1: Spike by hand.** In `background.ts`: `chrome.runtime.onInstalled` → `contextMenus.create({ id: 'rescue-image', title: 'Rescue recipe from this image', contexts: ['image'] })`. `onClicked(info, tab)`: `chrome.sidePanel.open({ windowId })` synchronously first, then `executeScript` a self-contained function that finds the `img` whose `currentSrc`/`src` equals `info.srcUrl`, scrolls it into view, returns its `getBoundingClientRect()` and `devicePixelRatio`; then `chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' })`.
- [ ] **Step 2: Try it** on three real recipe sites (one with lazy-loaded `srcset` images, one with an image larger than the viewport). Pass = the cropped image Gemini receives shows the recipe on all three.
- [ ] **Step 3: Decide.** Pass → wire the panel side and add a fake-chrome test: writing `pendingImage` to session storage triggers one Gemini call with an `inlineData` part. Fail → revert this task's changes, leave `contextMenus` out of the manifest, and add to README Known limits: "Right-click on a web image isn't supported; save or copy the image and paste it into the panel."
- [ ] **Step 4: Run** `npm test && npm run build` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Right-click an image to read its recipe"` (or `"Note: right-click image not supported"`)

---

### Task 8: Something went wrong (cook mode)

**Files:**
- Modify: `src/lib/prompts.ts` (`fixPrompt`, `FIX_SCHEMA`), `src/sidepanel/views.ts` (`ViewState.fix`; `renderCook` renders the fix box), `src/sidepanel/aiViews.ts` (`renderFix`), `src/sidepanel/ai.ts` (`askFix`), `src/sidepanel/main.ts` (`cookGo` clears `fix`)
- Test: `tests/aiPanel.test.ts`, `tests/geminiRecipe.test.ts`

**Interfaces:**
- Produces:
```ts
export interface FixAnswer { fix: string[]; avoidNextTime?: string }   // fix: 2–4 items
export const FIX_PROBLEMS = ['Too salty', 'Too spicy', 'Burning / sticking', 'Too thick', 'Too runny', 'Split / curdled'] as const;
export function fixPrompt(recipe: Recipe, p: Presentation, stepIndex: number, problem: string): GenerateRequest;
// ViewState.fix?: { stepIndex: number; open: boolean; answer?: FixAnswer }
```
- `fixPrompt` sends the presented (scaled, converted) ingredients and steps, the step number and text, and the problem. Not cached.
- Copy: link "Something went wrong?"; text box placeholder "Or describe it…"; answer heading "Try this"; optional line "Next time: …".

- [ ] **Step 1: Write the failing tests:** `fixPrompt` includes the scaled line (factor 2 → `'2 cups toor dal'` from `'1 cup toor dal'`) and "Step 3"; panel: enter cook mode, open "Something went wrong?", click "Too salty" → answer items shown; press → (ArrowRight) → fix box gone; typing in the text box and pressing ArrowRight does **not** move the step (existing keydown guard on inputs — assert it).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** `stillValid`: same view object and same `cookIndex`.
- [ ] **Step 4: Run** `npm test && npm run build` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Cook mode: ask Gemini when something goes wrong"`

---

### Task 9: Versions, with Diet and Swap

**Files:**
- Modify: `src/lib/prompts.ts` (`versionPrompt`), `src/lib/geminiRecipe.ts` (`buildVersion`), `src/sidepanel/views.ts` (`ViewState.base?: ViewState`, `ViewState.swappingIndex: number | null`; changed-line marks; ⇄ button per ingredient when `aiReady()`), `src/sidepanel/aiViews.ts` (`renderChangeMenu`, `renderVersionBar`, `renderSwapForm`), `src/sidepanel/ai.ts` (`makeVersion`), `src/sidepanel/main.ts` (`setCurrent(view)`; `newView(recipe, origin, base?)` copies `base.factor`)
- Test: `tests/geminiRecipe.test.ts`, `tests/aiPanel.test.ts`

**Interfaces:**
- Produces:
```ts
export type VersionRequest =
  | { kind: 'diet'; diet: 'Vegetarian' | 'Vegan' | 'Jain' | 'Low-oil' }
  | { kind: 'swap'; index: number; have?: string }
  | { kind: 'equipment'; equipment: 'Air fryer' | 'Pressure cooker' | 'Instant Pot' | 'Oven' | 'Stovetop' }
  | { kind: 'translate'; language: string }
  | { kind: 'rewrite' };
export function versionPrompt(base: Recipe, req: VersionRequest): GenerateRequest; // full recipe in RECIPE_SCHEMA + LINE_RULES
export function versionLabel(base: Recipe, req: VersionRequest): string; // 'Vegetarian', 'Without cream', 'Air fryer', 'हिन्दी', 'Step by step'
export function buildVersion(base: Recipe, req: VersionRequest, g: GeminiRecipe): Recipe;
export async function makeVersion(req: VersionRequest): Promise<void>; // cached under cacheKey(idOf(base), 'version', JSON.stringify(req))
```
- `buildVersion`: `variant = { kind, label, baseName: base.name, baseId: idOf(base) }`; keeps `sourceUrl`, `image`; `changed` from ingredient lines flagged `changed` (with `was`); servings from answer else base; nutrition kept for `translate`, `rewrite`, `equipment`, dropped for `diet`, `swap`.
- Swap label: "Without <ingredientName(line)>" (reuse `ingredientName` from `shopping.ts`).
- Version bar copy: "<emoji> <label> version · ↩ Original"; emoji per kind: diet 🌱, swap ⇄, equipment 🍳, translate 🌐, rewrite 📝. ↩ shown only when `view.base` exists.
- Changed ingredient line: a `−` line with `was` (class `was`, struck through) above the `+` new line.

- [ ] **Step 1: Write the failing tests:**
  - `buildVersion` diet: base 4 servings with nutrition; answer swaps chicken → paneer → `changed[0].was === '500 g chicken'`, no nutrition, `idOf` differs from base, `displayName` is "Butter Paneer · Vegetarian".
  - `versionPrompt` swap includes the ingredient line and the `have` text.
  - Panel: Gemini on, ✨ Change → Diet → Vegetarian → bar "🌱 Vegetarian version", `− 500 g chicken` and `+ 400 g paneer` shown; `+` scales the version; ↩ Original → base with its earlier scale; ✨ Change → Vegetarian again → **no** new fetch (cache).
  - Save the version → box lists "Butter Paneer · Vegetarian" with "from Butter Chicken".
  - Review Focus 5 — open that version from the box with the base not saved → opens, shows "from Butter Chicken", no ↩ Original button.
  - Gemini off: no ⇄ buttons; ✨ Change still visible, pressing an item shows the "Gemini is off" sentence.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** `stillValid`: `current() === baseView`. Opening a version: `setCurrent(newView(version, baseView.origin, baseView))`. Box-opened versions have no `base` ViewState.
- [ ] **Step 4: Run** `npm test && npm run build` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Recipe versions: diet changes and ingredient swaps"`

---

### Task 10: Equipment, Translate, Rewrite

**Files:**
- Modify: `src/lib/prompts.ts` (per-kind instructions in `versionPrompt`), `src/lib/geminiRecipe.ts` (`buildVersion` translate + rewrite rules), `src/sidepanel/aiViews.ts` (menu items; "Other…" language input), `src/sidepanel/views.ts` (changed steps class `changed`; "Before you start" section above Method when `recipe.prep`; `renderCook` shows prep as a first screen), `src/sidepanel/main.ts` (`enterCook`/`cookGo`: `cookIndex` may be `-1` when `recipe.prep` is set)
- Test: `tests/geminiRecipe.test.ts`, `tests/aiPanel.test.ts`

**Interfaces:**
- Consumes: Task 9 `VersionRequest`, `buildVersion`.
- Translate rules in `buildVersion`: if answer ingredient count === base count → `allergens = allergensOf(base)` (indexes still valid), else `allergensUnchecked = true`. Prompt instructs: keep each line's leading quantity and unit abbreviation untranslated; translate the rest; same number of lines in the same order.
- `views.renderFacts`: when `recipe.allergensUnchecked`, show "Allergens not checked for this language." instead of chips/"none spotted".
- Rewrite: `prep` from answer; ingredients copied from base unchanged (ignore any ingredient changes in the answer).
- Menu copy: Equipment ▸ Air fryer, Pressure cooker, Instant Pot, Oven, Stovetop · Translate ▸ हिन्दी, English, Other… · Rewrite the method.

- [ ] **Step 1: Write the failing tests:**
  - translate fixture (Hindi, same line count, steps with `timerMinutes`) → `allergensOf(version)` equals base's hits; `stepTimerMinutes(step)` returns the structured minutes; `transformLine(ingredient, 2, 'metric')` converts the cup line.
  - translate with a different line count → `allergensUnchecked: true`; panel shows "Allergens not checked for this language."
  - rewrite → `prep` set, ingredients identical to base; panel shows "Before you start"; cook mode opens on the prep screen, → goes to step 1.
  - equipment → changed steps carry class `changed`; timer button shows the answer's minutes.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run build` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Versions: equipment, translate and rewrite the method"`

---

### Task 11: Hidden allergens

**Files:**
- Modify: `src/lib/prompts.ts` (`hiddenAllergenPrompt`, schema with `allergen` enum = the 11 `AllergenId`s), `src/lib/allergens.ts` (`mergeHiddenAllergens`; `ALLERGEN_DISCLAIMER` unchanged plus new `GEMINI_ALLERGEN_NOTE`), `src/sidepanel/views.ts` (`renderFacts`: button and ✨ chips), `src/sidepanel/ai.ts` (`checkHiddenAllergens`; cached under `cacheKey(idOf(recipe), 'allergens')`)
- Test: `tests/allergens.test.ts`, `tests/aiPanel.test.ts`

**Interfaces:**
- Produces:
```ts
export interface HiddenFind { index: number; allergen: AllergenId; reason: string }
export function mergeHiddenAllergens(hits: AllergenHit[], finds: HiddenFind[]): AllergenHit[];
export const GEMINI_ALLERGEN_NOTE = "✨ marks allergens Gemini found inside compound ingredients. Gemini's checks are guesses too.";
```
- Merge rules: a find for an allergen already present adds its line index (if new) and its reason; a new allergen becomes a hit with `level: 'possible'`, `source: 'gemini'`, `reasons`. Finds with an out-of-range `index` are dropped. Chip text gets a `✨` prefix when `source === 'gemini'`; its title lists the reasons.
- Button copy: "✨ Check hidden allergens"; after a check: "Checked with Gemini".
- Merged hits live in `ViewState.allergens` only (not written into the saved recipe); copy/print keep the name-based allergens.

- [ ] **Step 1: Write the failing tests:** merge adds `treenut` from "1 cup store-bought pesto" as `possible` with the reason; merging into an existing `dairy` hit adds the index without duplicating; out-of-range index dropped; panel: press the button → ✨ chip appears with `GEMINI_ALLERGEN_NOTE`; second press on the same recipe → no fetch.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run build` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Check for hidden allergens with Gemini"`

---

### Task 12: Tags on save, search by meaning, back-fill

**Files:**
- Modify: `src/lib/prompts.ts` (`tagPrompt`, `TAG_VOCABULARY`), `src/lib/semantic.ts`, `src/sidepanel/ai.ts` (`tagAndIndex(saved)`, `meaningSearch(query)`, `backfill()`), `src/sidepanel/main.ts` (`save` and `addToShoppingList` call `tagAndIndex` after `saveRecipe` when `aiReady()`), `src/sidepanel/boxViews.ts` (search `keydown` Enter → `meaningSearch`; "Similar recipes" list; placeholder), `src/sidepanel/aiViews.ts` (back-fill button and progress in Settings)
- Test: `tests/semantic.test.ts`, `tests/aiPanel.test.ts`

**Interfaces:**
- Produces:
```ts
// semantic.ts
export function embeddingText(r: SavedRecipe): string; // `${displayName(r.recipe)}. Tags: ${tags}. Ingredients: ${ingredients}`
export function cosine(a: Float32Array, b: Float32Array): number;
export function rankByMeaning(query: Float32Array, index: Map<string, Float32Array>,
  exclude: ReadonlySet<string>, opts?: { top?: number; min?: number }): string[]; // defaults top 8, min 0.55 (tune on a real box)
// prompts.ts
export const TAG_VOCABULARY: string[]; // below
export function tagPrompt(recipe: Recipe): GenerateRequest; // returns { tags: string[] } 3–6, prefer the vocabulary
```
- `TAG_VOCABULARY`: `indian, north indian, south indian, gujarati, bengali, punjabi, italian, chinese, thai, mexican, middle eastern, continental, baking, breakfast, lunch, dinner, snack, dessert, drink, side, vegetarian, vegan, jain, egg-free, gluten-free, quick, weeknight, weekend project`, plus one free tag for the main ingredient.
- Tags pass through `normaliseTag` and merge with existing tags (user tags never removed). Failure → small "Couldn't tag" hint on the card for 3 s; saving is never affected.
- Search placeholder when `aiReady()`: "Search names, notes, tags… · Enter to search by meaning". Typing never calls Gemini. Enter with an empty query does nothing.
- Back-fill copy: button "Tag and index my saved recipes"; progress "Indexing 12 of 40… · Cancel"; done "Done — 40 recipes indexed."; quota stop "Stopped at 23 of 40: Gemini's free limit — try again in a minute."

- [ ] **Step 1: Write the failing tests:**
  - `cosine` of equal vectors is 1; `rankByMeaning` returns ids by similarity, skips `exclude`, applies `min` and `top`.
  - Panel: ☆ Save with Gemini on → one tag call and one embed call; tags shown include the user's earlier tag and the new ones.
  - Typing "paneer" in box search → zero fetches. Enter on "something light" → one embed call; "Similar recipes" lists the nearest saved recipe that the word search didn't show.
  - Review Focus 4 — back-fill of 3 recipes where the 2nd embed returns 429 → stops, message "Stopped at 1 of 3: …", the first recipe's embedding stored.
  - Gemini off: ☆ Save makes zero fetches.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Query embeddings cached in a module `Map` for the session.
- [ ] **Step 4: Run** `npm test && npm run build` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Tags on save and search by meaning"`

---

### Task 13: Docs, version bump, real-key check

**Files:**
- Modify: `README.md`, `docs/demo-script.md` (end card "Free · Nothing leaves your browser unless you turn on Gemini"), `package.json` + `public/manifest.json` version `0.5.0`

- [ ] **Step 1: Update README:** a "Gemini (optional)" section listing the eight features; Settings and how to get a key; what is sent and when (copy the Settings note); permissions table rows for the optional Gemini host, `unlimitedStorage`, and `contextMenus` (only if Task 7 kept it); Known limits gains "Gemini-read recipes can be wrong — check quantities", "Translated versions' shopping items aren't grouped by aisle", and the Task 7 note if dropped. Change "makes no network requests" to "makes no network requests unless you turn on Gemini".
- [ ] **Step 2: Run** `npm test && npm run build` — PASS.
- [ ] **Step 3: Manual check with a real key** (load `dist/` unpacked): one page without JSON-LD, one photo, one fix in cook mode, Vegetarian, Air fryer, हिन्दी, Rewrite, hidden allergens on a recipe with pesto or curry paste, save + Enter search. Note anything wrong as issues before calling it done.
- [ ] **Step 4: Commit** `git commit -m "v0.5.0: Gemini features documented"`
