import { embed, errorMessage, GeminiError, listModels, testKey, type GeminiErrorCode, type GeminiSettings, type ModelChoice } from '../lib/gemini';
import { DEFAULT_EMBED_MODEL, DEFAULT_TEXT_MODEL } from '../lib/gemini';
import { cacheGet, cacheKey, cachePut, loadEmbeddings, loadSettings, putEmbedding, saveSettings } from '../lib/geminiStore';
import { idOf, linesHash, normaliseTag, type SavedRecipe } from '../lib/boxModel';
import { loadBox, loadSaved, updateSaved } from '../lib/boxStore';
import { embeddingText, rankByMeaning } from '../lib/semantic';
import { assertReady, generate } from '../lib/gemini';
import { buildVersion, recipeFromGemini } from '../lib/geminiRecipe';
import { fileToImagePart } from './image';
import { mergeHiddenAllergens, type HiddenFind } from '../lib/allergens';
import { fixPrompt, hiddenAllergenPrompt, pageTextPrompt, photoPrompt, tagPrompt, versionLabel, versionPrompt, type FixAnswer, type TagAnswer, type GeminiRecipe, type HiddenAllergenAnswer, type VersionRequest } from '../lib/prompts';
import type { ViewState } from './views';
import type { Recipe } from '../lib/recipe';

export interface AiState {
  settings: GeminiSettings;
  busy?: { label: string; token: number; stream?: { text: string; attempt: number } };
  error?: string;
  /** Why `error` is set; the busy bar offers a Settings link for some codes. */
  errorCode?: GeminiErrorCode;
  keyStatus?: string;
  /** Id of the saved recipe whose tagging just failed; shown for a few seconds. */
  tagHint?: string;
  /** Search by meaning (Enter in the box search). */
  meaning?: { query: string; ids: string[]; pending: boolean; error?: string };
  /** Back-fill of tags and embeddings for the saved recipes. */
  backfill?: { running: boolean; done: number; total: number; message?: string };
  /** The models the key can use, for the Settings dropdowns. Unset until Settings asks; cleared when the key or the switch changes. */
  models?: ModelsState;
}

export interface ModelsState {
  status: 'loading' | 'ready' | 'failed';
  text: ModelChoice[];
  embed: ModelChoice[];
  /** The person chose "Other…": that field is a text box again. */
  other: { text: boolean; embed: boolean };
}

export const GEMINI_ORIGIN = 'https://generativelanguage.googleapis.com/*';

export const ai: AiState = {
  settings: { enabled: false, apiKey: '', textModel: DEFAULT_TEXT_MODEL, embedModel: DEFAULT_EMBED_MODEL },
};

let onChange: () => void = () => undefined;
/** Redraws only the live preview of a streaming answer; a full render would disturb typing and scrolling. */
let onStream: () => void = () => undefined;
let counter = 0;
let controller: AbortController | undefined;
/** How often the live preview redraws while an answer streams in. */
export const STREAM_REDRAW_MS = 100;

export async function initAi(rerender: () => void, restream: () => void = rerender): Promise<void> {
  onChange = rerender;
  onStream = restream;
  ai.settings = await loadSettings();
}

/** Gemini is ready and the browser is online: the quiet features (tags on save, meaning search, back-fill) do nothing offline. */
export function meaningReady(): boolean {
  return aiReady() && navigator.onLine !== false;
}

export function aiReady(): boolean {
  return ai.settings.enabled && ai.settings.apiKey !== '';
}

export type OnText = (text: string, attempt: number) => void;

/** Runs one Gemini job. A newer runAi or cancelAi() aborts the older; its result is discarded.
 *  The job passes `onText` to generate() so the answer shows in the busy bar as it streams in.
 *  `stillValid` is checked after the await: false → result dropped silently.
 *  Resolves to undefined when dropped, cancelled or failed (then `ai.error` says why). */
export async function runAi<T>(
  label: string,
  job: (signal: AbortSignal, onText: OnText) => Promise<T>,
  stillValid: () => boolean,
): Promise<T | undefined> {
  controller?.abort();
  const mine = new AbortController();
  controller = mine;
  const token = ++counter;
  ai.busy = { label, token };
  ai.error = undefined;
  ai.errorCode = undefined;
  onChange();
  let redraw: ReturnType<typeof setTimeout> | undefined;
  const onText: OnText = (text, attempt) => {
    if (token !== counter || !ai.busy) return;
    ai.busy.stream = { text, attempt };
    redraw ??= setTimeout(() => {
      redraw = undefined;
      if (token === counter) onStream();
    }, STREAM_REDRAW_MS);
  };
  try {
    const result = await job(mine.signal, onText);
    if (token !== counter || !stillValid()) return undefined;
    return result;
  } catch (e) {
    if (token !== counter || !stillValid()) return undefined;
    const code: GeminiErrorCode = e instanceof GeminiError ? e.code : (e as Error)?.name === 'AbortError' ? 'aborted' : 'other';
    if (code === 'aborted') return undefined;
    ai.error = errorMessage(code);
    ai.errorCode = code;
    return undefined;
  } finally {
    clearTimeout(redraw);
    if (token === counter) {
      ai.busy = undefined;
      controller = undefined;
      onChange();
    }
  }
}

/** Forgets the last error: it belonged to something the person has since moved on from. */
export function clearAiError(): void {
  ai.error = undefined;
  ai.errorCode = undefined;
}

export function cancelAi(): void {
  counter++;
  controller?.abort();
  controller = undefined;
  ai.busy = undefined;
  onChange();
}

/** Call straight from the click handler: chrome.permissions.request needs the user gesture. */
export async function setEnabled(on: boolean): Promise<void> {
  ai.keyStatus = undefined;
  clearAiError();
  if (!on) {
    // Work already running must not keep calling Google after the person turned Gemini off.
    cancelBackfill();
    cancelAi();
  }
  let granted = false;
  if (on) {
    try {
      granted = await chrome.permissions.request({ origins: [GEMINI_ORIGIN] });
    } catch {
      granted = false;
    }
    if (!granted) ai.keyStatus = errorMessage('permission');
  }
  ai.settings = await saveSettings({ enabled: on && granted });
  ai.models = undefined;
  onChange();
}

// setKey and setModels update state without re-rendering: they fire on `change`, which
// happens as the person clicks "Test key"; replacing the button then would swallow the click.
export async function setKey(key: string): Promise<void> {
  ai.settings = await saveSettings({ apiKey: key });
  ai.models = undefined;
  ai.keyStatus = undefined;
  clearAiError();
}

export async function setModels(text: string, embed: string): Promise<void> {
  ai.settings = await saveSettings({ textModel: text, embedModel: embed });
}

/** Fetches the models the key can use. A key or switch change while it runs discards the answer. */
export async function loadModels(): Promise<void> {
  const mine: ModelsState = { status: 'loading', text: [], embed: [], other: { text: false, embed: false } };
  ai.models = mine;
  let next: ModelsState;
  try {
    next = { ...mine, status: 'ready', ...(await listModels(ai.settings)) };
  } catch {
    next = { ...mine, status: 'failed' };
  }
  if (ai.models !== mine) return;
  ai.models = next;
  onChange();
}

/** "Other…" in a model dropdown: that field becomes a text box. */
export function chooseOtherModel(which: 'text' | 'embed'): void {
  if (!ai.models) return;
  ai.models.other[which] = true;
  onChange();
}

export async function checkKey(): Promise<void> {
  ai.keyStatus = 'Checking…';
  onChange();
  try {
    await testKey({ ...ai.settings, enabled: true });
    ai.keyStatus = '✓ Key works';
  } catch (e) {
    ai.keyStatus = errorMessage(e instanceof GeminiError ? e.code : 'other');
  }
  onChange();
}

// ------------------------------------------------------------------ page reading

export interface PagePayload { url: string; title: string; text: string; image?: string }

/** What readPageWithGemini needs from the panel (which owns the page state). */
export interface PageHooks {
  /** Runs the injected collector in the active tab. */
  collect(): Promise<PagePayload | undefined>;
  /** URL of the page the panel is showing. */
  currentUrl(): string | undefined;
  show(recipe: Recipe): void;
  /** Pinned-slot generation: changes whenever the pinned photo slot is replaced, closed or refreshed. */
  photoSlot(): number;
  /** Puts a photo recipe in the pinned Page slot. */
  showPhoto(recipe: Recipe): void;
  message(title: string): void;
  /** The view on screen, whichever tab it is on. */
  view(): ViewState | null;
  /** Puts a version on screen in place of `base`. */
  openVersion(version: Recipe, base: ViewState): void;
}

let pageHooks: PageHooks | undefined;
export function bindPage(hooks: PageHooks): void {
  pageHooks = hooks;
}

export const GEMINI_FOUND_NOTHING = "Gemini didn't find a recipe on this page either.";

export async function readPageWithGemini(): Promise<void> {
  const hooks = pageHooks;
  if (!hooks) return;
  const urlAtStart = hooks.currentUrl();
  const answer = await runAi(
    'Reading the page',
    async (signal, onText) => {
      // Gemini off or no key: fail before touching the page.
      assertReady(ai.settings);
      const page = await hooks.collect();
      if (!page) throw new GeminiError('other', 'page could not be read');
      const g = await generate<GeminiRecipe>(pageTextPrompt(page), ai.settings, { signal, onText });
      if (g.found === false) return { none: true as const };
      return { recipe: recipeFromGemini(g, { origin: 'page-text', sourceUrl: page.url, image: page.image }) };
    },
    () => hooks.currentUrl() === urlAtStart,
  );
  if (!answer) return;
  if ('none' in answer) hooks.message(GEMINI_FOUND_NOTHING);
  else hooks.show(answer.recipe);
}

export const NOT_AN_IMAGE = "That isn't an image.";
export const GEMINI_FOUND_NO_PHOTO_RECIPE = "Gemini didn't find a recipe in that photo.";

export async function readPhotoWithGemini(file: Blob): Promise<void> {
  const hooks = pageHooks;
  if (!hooks) return;
  if (!file.type.startsWith('image/')) {
    ai.error = NOT_AN_IMAGE;
    ai.errorCode = 'other';
    onChange();
    return;
  }
  const slotAtStart = hooks.photoSlot();
  const answer = await runAi(
    'Reading the photo',
    async (signal, onText) => {
      assertReady(ai.settings);
      const image = await fileToImagePart(file);
      const g = await generate<GeminiRecipe>(photoPrompt(image), ai.settings, { signal, onText });
      if (g.found === false) return { none: true as const };
      return { recipe: recipeFromGemini(g, { origin: 'photo' }) };
    },
    () => hooks.photoSlot() === slotAtStart,
  );
  if (!answer) return;
  if ('none' in answer) {
    ai.error = GEMINI_FOUND_NO_PHOTO_RECIPE;
    ai.errorCode = 'other';
    onChange();
  } else hooks.showPhoto(answer.recipe);
}

/** Cook-mode help. Not cached. Valid only while the same view is on the same step. */
export async function askFix(view: ViewState, problem: string): Promise<void> {
  const stepIndex = view.cookIndex;
  const answer = await runAi(
    'Finding a fix',
    async (signal, onText) => {
      assertReady(ai.settings);
      const g = await generate<FixAnswer>(fixPrompt(view.recipe, { factor: view.factor, system: view.system }, stepIndex, problem), ai.settings, { signal, onText });
      const fix = (Array.isArray(g.fix) ? g.fix : []).filter((f) => typeof f === 'string' && f.trim() !== '');
      if (!fix.length) throw new GeminiError('other', 'empty fix');
      return { fix, avoidNextTime: g.avoidNextTime?.trim() || undefined } as FixAnswer;
    },
    () => view.mode === 'cook' && view.cookIndex === stepIndex,
  );
  if (!answer) return;
  view.fix = { stepIndex, open: true, answer };
  onChange();
}

/** Asks Gemini for a version of the recipe on screen and opens it. Cached per base recipe and request. */
export async function makeVersion(req: VersionRequest): Promise<void> {
  const hooks = pageHooks;
  const baseView = hooks?.view();
  if (!hooks || !baseView) return;
  const base = baseView.recipe;
  // The ingredient hash keeps an answer from outliving an edit the site made to its recipe.
  const key = cacheKey(`${idOf(base)}:${linesHash(base.ingredients)}`, 'version', JSON.stringify(req));
  const version = await runAi(
    versionLabel(base, req),
    async (signal, onText) => {
      assertReady(ai.settings);
      const cached = await cacheGet<GeminiRecipe>(key);
      const g = cached ?? (await generate<GeminiRecipe>(versionPrompt(base, req), ai.settings, { signal, onText }));
      const built = buildVersion(base, req, g); // throws bad-answer before a bad answer is cached
      if (!cached) await cachePut(key, g);
      return built;
    },
    () => hooks.view() === baseView,
  );
  if (version) hooks.openVersion(version, baseView);
}

/** Asks Gemini for allergens inside compound ingredients and merges them into the view's chips.
 *  Cached per recipe; the merged hits live in the view only, never in the saved recipe. */
export async function checkHiddenAllergens(view: ViewState): Promise<void> {
  const hooks = pageHooks;
  if (!hooks) return;
  const recipe = view.recipe;
  const key = cacheKey(`${idOf(recipe)}:${linesHash(recipe.ingredients)}`, 'allergens');
  const finds = await runAi(
    'Checking for hidden allergens',
    async (signal, onText) => {
      assertReady(ai.settings);
      const cached = await cacheGet<HiddenFind[]>(key);
      if (cached) return cached;
      const g = await generate<HiddenAllergenAnswer>(hiddenAllergenPrompt(recipe), ai.settings, { signal, onText });
      if (!g || !Array.isArray(g.finds)) throw new GeminiError('bad-answer', 'no finds list');
      const clean = g.finds.filter((f) => f && typeof f.reason === 'string' && typeof f.index === 'number');
      await cachePut(key, clean);
      return clean;
    },
    () => hooks.view() === view,
  );
  if (!finds) return;
  view.allergens = mergeHiddenAllergens(view.allergens, finds, recipe.ingredients.length);
  view.allergensChecked = true;
  onChange();
}

// ------------------------------------------------------------------ tags and meaning

/** Asks Gemini for tags, merges them into what the person already has, and stores them. */
async function tagStep(saved: SavedRecipe, settings: GeminiSettings, signal?: AbortSignal): Promise<SavedRecipe | undefined> {
  const g = await generate<TagAnswer>(tagPrompt(saved.recipe), settings, { signal });
  const fresh = (Array.isArray(g?.tags) ? g.tags : []).filter((t) => typeof t === 'string').map(normaliseTag).filter(Boolean);
  if (!fresh.length) throw new GeminiError('bad-answer', 'no tags');
  // Read the saved copy again: the person may have added or removed tags while Gemini thought.
  const current = await loadSaved(saved.id);
  if (!current) return undefined; // deleted meanwhile
  const tags = [...new Set([...current.tags, ...fresh])];
  await updateSaved(saved.id, { tags });
  return { ...current, tags };
}

async function indexStep(saved: SavedRecipe, settings: GeminiSettings, signal?: AbortSignal): Promise<void> {
  const vector = (await embed([embeddingText(saved)], settings, { signal }))[0];
  if (!vector) throw new GeminiError('bad-answer', 'no embedding');
  if (!(await loadSaved(saved.id))) return; // deleted meanwhile: do not leave an orphan embedding
  await putEmbedding(saved.id, settings.embedModel, vector);
}

const tagging = new Set<string>();
let hintHandle: ReturnType<typeof setTimeout> | undefined;

/** Quiet background job after ☆ Save / + Shopping list: it never touches `ai.busy` or `ai.error`
 *  and never blocks saving. A failed tag call only shows a short hint on the card. */
export async function tagAndIndex(saved: SavedRecipe): Promise<void> {
  // A new save supersedes an older failure hint for the same recipe.
  if (ai.tagHint === saved.id) {
    ai.tagHint = undefined;
    onChange();
  }
  if (!meaningReady() || tagging.has(saved.id)) return;
  const settings = ai.settings;
  tagging.add(saved.id);
  try {
    if ((await loadEmbeddings(settings.embedModel)).has(saved.id)) return;
    let tagged: SavedRecipe | undefined;
    try {
      tagged = await tagStep(saved, settings);
    } catch {
      ai.tagHint = saved.id;
      onChange();
      clearTimeout(hintHandle);
      hintHandle = setTimeout(() => {
        ai.tagHint = undefined;
        onChange();
      }, 3000);
      return;
    }
    if (!tagged) return;
    try {
      await indexStep(tagged, settings);
    } catch {
      // Not indexed yet: "Tag and index my saved recipes" in Settings picks it up.
    }
  } finally {
    tagging.delete(saved.id);
  }
}

// Query vectors for this session, so pressing Enter twice on the same words costs nothing.
const queryVectors = new Map<string, Float32Array>();

/** Enter in the box search. `exclude` are the ids the word search already shows. */
export async function meaningSearch(raw: string, exclude: ReadonlySet<string>): Promise<void> {
  const query = raw.trim();
  if (!query || !meaningReady()) return;
  const settings = ai.settings;
  const mine: NonNullable<AiState['meaning']> = { query, ids: [], pending: true };
  ai.meaning = mine;
  onChange();
  try {
    const cacheId = `${settings.embedModel}\n${query}`;
    let vector = queryVectors.get(cacheId);
    if (!vector) {
      const v = (await embed([query], settings))[0];
      if (!v) throw new GeminiError('bad-answer', 'no embedding');
      vector = Float32Array.from(v);
      queryVectors.set(cacheId, vector);
    }
    const index = await loadEmbeddings(settings.embedModel);
    if (ai.meaning !== mine) return;
    ai.meaning = { query, ids: rankByMeaning(vector, index, exclude), pending: false };
  } catch (e) {
    if (ai.meaning !== mine) return;
    const code: GeminiErrorCode = e instanceof GeminiError ? e.code : 'other';
    ai.meaning = { query, ids: [], pending: false, error: errorMessage(code) };
  }
  onChange();
}

let backfillControl: AbortController | undefined;
// Set before the first await: two calls in the same tick must not both start a run.
let backfillStarted = false;

/** Tags and indexes every saved recipe that has no embedding yet, one at a time. Stops at the first error. */
export async function backfill(): Promise<void> {
  if (!meaningReady() || backfillStarted || ai.backfill?.running) return;
  backfillStarted = true;
  const settings = ai.settings;
  const control = new AbortController();
  backfillControl = control;
  let items: SavedRecipe[];
  let have: Awaited<ReturnType<typeof loadEmbeddings>>;
  try {
    items = (await loadBox()).sort((a, b) => b.savedAt - a.savedAt);
    have = await loadEmbeddings(settings.embedModel);
  } catch (e) {
    backfillStarted = false; // a failed read must not wedge later runs
    if (backfillControl === control) backfillControl = undefined;
    throw e;
  }
  const todo = items.filter((i) => !have.has(i.id));
  const total = items.length;
  let done = total - todo.length; // already indexed counts as done
  let skipped = 0;
  const state = { running: true, done, total } as NonNullable<AiState['backfill']>;
  ai.backfill = state;
  onChange();
  try {
    for (const item of todo) {
      if (control.signal.aborted) throw new GeminiError('aborted');
      try {
        const tagged = await tagStep(item, settings, control.signal);
        if (tagged) await indexStep(tagged, settings, control.signal);
        state.done = ++done;
      } catch (e) {
        // One unreadable answer must not wedge every later run on the same recipe.
        if (!(e instanceof GeminiError && (e.code === 'bad-answer' || e.code === 'blocked'))) throw e;
        skipped++;
      }
      onChange();
    }
    ai.backfill = {
      running: false,
      done,
      total,
      message: `Done — ${done} recipe${done === 1 ? '' : 's'} indexed${skipped ? `, ${skipped} skipped` : ''}.`,
    };
  } catch (e) {
    const code: GeminiErrorCode = e instanceof GeminiError ? e.code : (e as Error)?.name === 'AbortError' ? 'aborted' : 'other';
    ai.backfill = {
      running: false,
      done,
      total,
      message: code === 'aborted' ? `Cancelled at ${done} of ${total}.` : `Stopped at ${done} of ${total}: ${errorMessage(code)}`,
    };
  } finally {
    if (backfillControl === control) backfillControl = undefined;
    backfillStarted = false;
  }
  onChange();
}

export function cancelBackfill(): void {
  backfillControl?.abort();
}
