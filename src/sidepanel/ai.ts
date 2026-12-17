import { errorMessage, GeminiError, testKey, type GeminiErrorCode, type GeminiSettings } from '../lib/gemini';
import { DEFAULT_EMBED_MODEL, DEFAULT_TEXT_MODEL } from '../lib/gemini';
import { cacheGet, cacheKey, cachePut, loadSettings, saveSettings } from '../lib/geminiStore';
import { idOf } from '../lib/boxModel';
import { assertReady, generate } from '../lib/gemini';
import { buildVersion, recipeFromGemini } from '../lib/geminiRecipe';
import { fileToImagePart } from './image';
import { mergeHiddenAllergens, type HiddenFind } from '../lib/allergens';
import { fixPrompt, hiddenAllergenPrompt, pageTextPrompt, photoPrompt, versionLabel, versionPrompt, type FixAnswer, type GeminiRecipe, type HiddenAllergenAnswer, type VersionRequest } from '../lib/prompts';
import type { ViewState } from './views';
import type { Recipe } from '../lib/recipe';

export interface AiState {
  settings: GeminiSettings;
  busy?: { label: string; token: number };
  error?: string;
  /** Why `error` is set; the busy bar offers a Settings link for some codes. */
  errorCode?: GeminiErrorCode;
  keyStatus?: string;
}

export const GEMINI_ORIGIN = 'https://generativelanguage.googleapis.com/*';

export const ai: AiState = {
  settings: { enabled: false, apiKey: '', textModel: DEFAULT_TEXT_MODEL, embedModel: DEFAULT_EMBED_MODEL },
};

let onChange: () => void = () => undefined;
let counter = 0;
let controller: AbortController | undefined;

export async function initAi(rerender: () => void): Promise<void> {
  onChange = rerender;
  ai.settings = await loadSettings();
}

export function aiReady(): boolean {
  return ai.settings.enabled && ai.settings.apiKey !== '';
}

/** Runs one Gemini job. A newer runAi or cancelAi() aborts the older; its result is discarded.
 *  `stillValid` is checked after the await: false → result dropped silently.
 *  Resolves to undefined when dropped, cancelled or failed (then `ai.error` says why). */
export async function runAi<T>(
  label: string,
  job: (signal: AbortSignal) => Promise<T>,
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
  try {
    const result = await job(mine.signal);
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
    if (token === counter) {
      ai.busy = undefined;
      controller = undefined;
      onChange();
    }
  }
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
  onChange();
}

// setKey and setModels update state without re-rendering: they fire on `change`, which
// happens as the person clicks "Test key"; replacing the button then would swallow the click.
export async function setKey(key: string): Promise<void> {
  ai.settings = await saveSettings({ apiKey: key });
  ai.keyStatus = undefined;
}

export async function setModels(text: string, embed: string): Promise<void> {
  ai.settings = await saveSettings({ textModel: text, embedModel: embed });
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
    async (signal) => {
      // Gemini off or no key: fail before touching the page.
      assertReady(ai.settings);
      const page = await hooks.collect();
      if (!page) throw new GeminiError('other', 'page could not be read');
      const g = await generate<GeminiRecipe>(pageTextPrompt(page), ai.settings, { signal });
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
    async (signal) => {
      assertReady(ai.settings);
      const image = await fileToImagePart(file);
      const g = await generate<GeminiRecipe>(photoPrompt(image), ai.settings, { signal });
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
    async (signal) => {
      assertReady(ai.settings);
      const g = await generate<FixAnswer>(fixPrompt(view.recipe, { factor: view.factor, system: view.system }, stepIndex, problem), ai.settings, { signal });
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
  const key = cacheKey(idOf(base), 'version', JSON.stringify(req));
  const version = await runAi(
    versionLabel(base, req),
    async (signal) => {
      assertReady(ai.settings);
      const cached = await cacheGet<GeminiRecipe>(key);
      const g = cached ?? (await generate<GeminiRecipe>(versionPrompt(base, req), ai.settings, { signal }));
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
  const key = cacheKey(idOf(recipe), 'allergens');
  const finds = await runAi(
    'Checking for hidden allergens',
    async (signal) => {
      assertReady(ai.settings);
      const cached = await cacheGet<HiddenFind[]>(key);
      if (cached) return cached;
      const g = await generate<HiddenAllergenAnswer>(hiddenAllergenPrompt(recipe), ai.settings, { signal });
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
