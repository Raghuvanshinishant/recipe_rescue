import { allergensOf } from '../lib/allergens';
import { EMPTY_SHOPPING, idOf, normaliseTag, type SavedRecipe, type ShoppingState } from '../lib/boxModel';
import { loadBox, loadShopping, onBoxChanged, removeSaved, saveRecipe, saveShopping, updateSaved } from '../lib/boxStore';
import { findRecipeNode } from '../lib/jsonld';
import { PENDING_IMAGE_KEY, REFRESH_MESSAGE, PENDING_IMAGE_MAX_AGE_MS, RING_STOP, type PendingImage } from '../lib/messages';
import { cropToPart } from './image';
import { recipeToMarkdown } from '../lib/present';
import { normaliseRecipe, type Recipe } from '../lib/recipe';
import { factorFromAmount } from '../lib/scale';
import { canShareNatively, recipeShareText, shareNatively, whatsappUrl } from '../lib/share';
import { buildShoppingList, shoppingListText } from '../lib/shopping';
import { formatCountdown } from '../lib/timers';
import {
  ALARM_PREFIX,
  cancelTimer,
  loadTimers,
  onTimersChanged,
  startTimer,
  timerKey,
  type TimerMap,
} from '../lib/timerStore';
import type { UnitSystem } from '../lib/units';
import { ai, bindPage, cancelAi, checkKey, initAi, askFix, checkHiddenAllergens, makeVersion, tagAndIndex, meaningSearch, backfill, cancelBackfill, readPageWithGemini, readPhotoWithGemini, clearAiError, aiReady, meaningReady, setEnabled, setKey, setModels, loadModels, chooseOtherModel } from './ai';
import { patchPreview, renderBusy, renderPinnedBar, renderSettings } from './aiViews';
import { renderBox, renderNav, renderShopping, type Tab } from './boxViews';
import { filterBox } from '../lib/boxModel';
import { el } from './dom';
import { renderCard, renderCook, type Actions, type SavedInfo, type ViewState } from './views';

const app = document.getElementById('app') as HTMLElement;

// --------------------------------------------------------------------- state

let tab: Tab = 'page';
/** The recipe on the open page, or a message saying why there is none. */
let pageView: ViewState | null = null;
let pageMessage: { title: string; detail?: string } = { title: 'Reading this page…' };
let lastUrl: string | undefined;
/** True while pageView is a photo recipe: tab switches and page loads leave it alone. */
let pinned = false;
/** Bumped whenever the pinned slot is replaced, closed or refreshed, so a slow photo read can tell. */
let pinGen = 0;
/** A saved recipe opened from the box. */
let boxView: ViewState | null = null;

let box: SavedRecipe[] = [];
let shopping: ShoppingState = EMPTY_SHOPPING;
let boxQuery = '';
let boxTag: string | null = null;
let confirmingDelete: string | null = null;
let listStatus: string | undefined;

let timers: TimerMap = {};
let tickHandle: number | undefined;
let flashHandle: number | undefined;
let notesHandle: number | undefined;

/** The recipe on screen, whichever tab it came from. */
function current(): ViewState | null {
  return tab === 'page' ? pageView : tab === 'box' ? boxView : null;
}

function newView(recipe: Recipe, origin: 'page' | 'box', base?: ViewState): ViewState {
  return {
    recipe,
    origin,
    base,
    allergens: allergensOf(recipe),
    allergenFocus: null,
    factor: base?.factor ?? 1, // a version keeps the scale it was made at
    system: loadSystem(),
    haveIngredient: new Set(),
    doneStep: new Set(),
    mode: 'card',
    cookIndex: 0,
    scalingIndex: null,
    swappingIndex: null,
  };
}

/** Replaces the recipe on screen (a version, or its base coming back). */
function setCurrent(view: ViewState): void {
  if (tab === 'page') pageView = view;
  else if (tab === 'box') boxView = view;
  render();
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- page reading

/** Runs inside the web page. Must be self-contained: Chrome serialises it. */
function collectJsonLd(): { url: string; blocks: string[] } {
  return {
    url: location.href,
    blocks: Array.from(
      document.querySelectorAll('script[type="application/ld+json"]'),
      (script) => script.textContent ?? '',
    ),
  };
}

/** Runs inside the web page, for the Read with Gemini button. Self-contained, like collectJsonLd. */
function collectPageText(): { url: string; title: string; text: string; image?: string } {
  return {
    url: location.href,
    title: document.title,
    text: document.body?.innerText ?? '',
    image: document.querySelector('meta[property="og:image"]')?.getAttribute('content') ?? undefined,
  };
}

const NO_RECIPE_TITLE = 'No recipe found on this page.';

bindPage({
  async collect() {
    const [tabInfo] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabInfo?.id === undefined) return undefined;
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tabInfo.id }, func: collectPageText });
    return result?.result;
  },
  currentUrl: () => lastUrl,
  show(recipe) {
    pageView = newView(recipe, 'page');
    if (tab === 'page') render();
  },
  message: (title) => setPageMessage(title),
  view: current,
  openVersion: (version, base) => setCurrent(newView(version, base.origin, base)),
  photoSlot: () => pinGen,
  showPhoto(recipe) {
    if (pageView?.mode === 'cook') setKeepAwake(false);
    pinned = true;
    pinGen++;
    pageView = newView(recipe, 'page');
    tab = 'page';
    render();
  },
});

/** Drops the pinned photo (if any) so the next page read starts clean. */
function unpin(): void {
  pinGen++;
  if (!pinned) return;
  pinned = false;
  clearPage();
}

async function readActiveTab(fromRefresh = false): Promise<void> {
  if (pinned) {
    if (!fromRefresh) return;
    unpin();
  } else if (fromRefresh) pinGen++;
  const [tabInfo] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tabInfo?.id === undefined) return setPageMessage('No page to read.');

  let payload: { url: string; blocks: string[] } | undefined;
  try {
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tabInfo.id }, func: collectJsonLd });
    payload = result?.result;
  } catch {
    // Cook mode keeps going if you glance at another tab mid-recipe.
    if (pageView?.mode === 'cook') return;
    clearPage();
    return setPageMessage(
      'Click the Recipe Rescue icon to read this page.',
      'Chrome lets the extension read a page only after you click its toolbar icon on that page. Chrome’s own pages (like the new tab page) can’t be read at all. Your recipe box and shopping list work anywhere.',
    );
  }
  if (!payload) return setPageMessage('Could not read this page.');
  if (payload.url === lastUrl && pageView) return; // same page: keep scale, ticks and cook position

  const node = findRecipeNode(payload.blocks);
  if (!node) {
    if (pageView?.mode === 'cook') return;
    if (payload.url !== lastUrl) leavePage();
    clearPage();
    lastUrl = payload.url;
    return setPageMessage(
      NO_RECIPE_TITLE,
      'Recipe Rescue reads the structured recipe data most recipe sites publish. This page doesn’t have any.',
    );
  }

  if (pageView?.mode === 'cook') setKeepAwake(false);
  leavePage();
  lastUrl = payload.url;
  pageView = newView(normaliseRecipe(node, payload.url), 'page');
  if (tab === 'page') render();
}

/** The page view is being replaced: a Gemini call and an error about the old one are both stale. */
function leavePage(): void {
  cancelAi();
  clearAiError();
}

function clearPage(): void {
  if (pageView?.mode === 'cook') setKeepAwake(false);
  pageView = null;
  lastUrl = undefined;
}

function setPageMessage(title: string, detail?: string): void {
  pageMessage = { title, detail };
  if (tab === 'page') render();
}

// ------------------------------------------------------------------- rendering

function render(): void {
  const view = current();
  const cooking = view?.mode === 'cook';
  document.body.classList.toggle('cooking', cooking);

  const listItems = shoppingItems();
  const nav = cooking ? null : renderNav(tab, box.length, listItems.filter((i) => !shopping.ticked.includes(i.key)).length, goTo);

  let body: Node[];
  if (view) {
    body = cooking ? renderCook(view, actions) : renderCard(view, actions);
  } else if (tab === 'page') {
    body = [
      el(
        'section',
        { class: 'empty' },
        el('h1', {}, pageMessage.title),
        pageMessage.detail ? el('p', {}, pageMessage.detail) : null,
        aiReady() ? el('p', { class: 'hint' }, 'Or paste (⌘V) or drop a photo of a recipe here.') : null,
        pageMessage.title === NO_RECIPE_TITLE
          ? el('button', { on: { click: () => void readPageWithGemini() } }, '✨ Read with Gemini')
          : null,
      ),
    ];
  } else if (tab === 'settings') {
    if (aiReady() && !ai.models) void loadModels();
    body = renderSettings(ai, {
      setEnabled: (on) => void setEnabled(on),
      setKey: (key) => void setKey(key),
      setModels: (text, embed) => void setModels(text, embed),
      otherModel: chooseOtherModel,
      checkKey: () => void checkKey(),
      openKeyPage: () => void chrome.tabs.create({ url: 'https://aistudio.google.com/apikey' }),
      backfill: () => void backfill(),
      cancelBackfill,
    });
  } else if (tab === 'box') {
    const meaning = ai.meaning && ai.meaning.query === boxQuery.trim() && meaningReady() ? ai.meaning : undefined;
    const shown = new Set(filterBox(box, boxQuery, boxTag).map((b) => b.id));
    body = renderBox({
      similar: (meaning?.ids ?? [])
        .filter((id) => !shown.has(id))
        .map((id) => box.find((b) => b.id === id))
        .filter((b): b is SavedRecipe => b !== undefined),
      similarPending: meaning?.pending ?? false,
      similarError: meaning?.error,
      meaningOn: meaningReady(),
      searchByMeaning: () => void meaningSearch(boxQuery, shown),
      items: box,
      query: boxQuery,
      tag: boxTag,
      confirmingDelete,
      setQuery(query) {
        boxQuery = query;
        renderKeepingFocus();
      },
      setTag(tagName) {
        boxTag = tagName;
        render();
      },
      open(id) {
        const saved = box.find((b) => b.id === id);
        if (!saved) return;
        boxView = newView(saved.recipe, 'box');
        render();
        window.scrollTo(0, 0);
      },
      askDelete(id) {
        confirmingDelete = id;
        render();
      },
      remove(id) {
        confirmingDelete = null;
        void removeSaved(id);
      },
    });
  } else {
    body = renderShopping({
      onList: Object.entries(shopping.recipes)
        .map(([id, factor]) => ({ item: box.find((b) => b.id === id), factor }))
        .filter((r): r is { item: SavedRecipe; factor: number } => r.item !== undefined),
      offList: box.filter((b) => !(b.id in shopping.recipes)),
      items: listItems,
      ticked: new Set(shopping.ticked),
      canShare: canShareNatively(),
      status: listStatus,
      add: (id) => void saveShopping({ ...shopping, recipes: { ...shopping.recipes, [id]: 1 } }),
      removeRecipe(id) {
        const { [id]: _gone, ...rest } = shopping.recipes;
        void saveShopping({ ...shopping, recipes: rest });
      },
      tick(key) {
        const ticked = shopping.ticked.includes(key) ? shopping.ticked.filter((k) => k !== key) : [...shopping.ticked, key];
        void saveShopping({ ...shopping, ticked });
      },
      clearTicked: () => void saveShopping({ ...shopping, ticked: [] }),
      clearAll: () => void saveShopping(EMPTY_SHOPPING),
      share: () => void shareText('Shopping list', listText(), (s) => flashList(s)),
      whatsapp: () => openWhatsApp(listText()),
      copy: () => copyText(listText(), (s) => flashList(s)),
    });
  }

  const busy = renderBusy(ai, cancelAi, () => goTo('settings'), () => {
    clearAiError();
    render();
  });
  const pinnedBar =
    pinned && tab === 'page' && !cooking
      ? renderPinnedBar(() => {
          unpin();
          render();
          void readActiveTab();
        })
      : null;
  app.replaceChildren(...[nav, pinnedBar, busy, ...body].filter((n): n is Node => n !== null));
  syncTicker();
}

/** Re-render without losing the caret in the search box or notes while typing. */
function renderKeepingFocus(): void {
  const active = document.activeElement;
  const selector =
    active instanceof HTMLInputElement && active.classList.contains('search')
      ? 'input.search'
      : active instanceof HTMLTextAreaElement
        ? 'textarea.notes'
        : null;
  const caret = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active.selectionStart : null;
  render();
  if (!selector) return;
  const again = app.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (again) {
    again.focus();
    if (caret !== null) again.setSelectionRange(caret, caret);
  }
}

function goTo(next: Tab): void {
  // Re-selecting the box tab from an open recipe goes back to the list.
  if (next === 'box' && tab === 'box') boxView = null;
  tab = next;
  clearAiError(); // an error belongs to what the person was doing, not to the next tab
  confirmingDelete = null;
  render();
  window.scrollTo(0, 0);
}

function shoppingItems() {
  return buildShoppingList(
    Object.entries(shopping.recipes).flatMap(([id, factor]) => {
      const saved = box.find((b) => b.id === id);
      return saved ? [{ name: saved.recipe.name, ingredients: saved.recipe.ingredients, factor }] : [];
    }),
  );
}

function listText(): string {
  return shoppingListText(shoppingItems(), new Set(shopping.ticked));
}

// --------------------------------------------------------------------- actions

function savedFor(view: ViewState): SavedRecipe | undefined {
  const id = idOf(view.recipe);
  return box.find((b) => b.id === id);
}

const actions: Actions = {
  stepServings(delta) {
    const view = current();
    if (!view) return;
    const base = view.recipe.servings;
    if (base) {
      const now = base * view.factor;
      const next = delta > 0 ? Math.floor(now + 1) : Math.max(1, Math.ceil(now - 1));
      view.factor = next / base;
    } else {
      // No servings on the page: scale in halves (×0.5, ×1, ×1.5 …).
      const f = view.factor;
      view.factor = delta > 0 ? Math.floor((f + 0.5) * 2) / 2 : Math.max(0.5, Math.ceil((f - 0.5) * 2) / 2);
    }
    view.factor = Math.min(view.factor, 50);
    render();
  },

  resetScale() {
    const view = current();
    if (!view) return;
    view.factor = 1;
    render();
  },

  setSystem(system) {
    const view = current();
    if (!view) return;
    view.system = system;
    try {
      localStorage.setItem('units', system);
    } catch {
      // Storage blocked: the choice just isn't remembered.
    }
    render();
  },

  toggleIngredient(i) {
    const view = current();
    if (view) toggle(view.haveIngredient, i);
  },

  toggleStep(i) {
    const view = current();
    if (view) toggle(view.doneStep, i);
  },

  openScale(i) {
    const view = current();
    if (!view) return;
    view.scalingIndex = i;
    view.scaleError = undefined;
    render();
  },

  applyScale(i, have) {
    const view = current();
    if (!view) return;
    const line = view.recipe.ingredients[i];
    const factor = line === undefined ? null : factorFromAmount(line, have);
    if (factor === null) {
      view.scaleError = 'Enter an amount like 300, 1.5 or 1 1/2.';
    } else {
      view.factor = factor;
      view.scalingIndex = null;
      view.scaleError = undefined;
    }
    render();
  },

  toggleTimer(stepIndex, minutes) {
    const view = current();
    if (!view) return;
    const key = timerKey(idOf(view.recipe), stepIndex, minutes);
    if (timers[key]) {
      chrome.notifications.clear(ALARM_PREFIX + key);
      chrome.runtime.sendMessage({ type: RING_STOP, key }).catch(() => undefined);
      void cancelTimer(key);
    } else {
      const step = view.recipe.steps[stepIndex]?.text ?? '';
      void startTimer(key, { minutes, recipe: view.recipe.name, step: truncate(step, 120) });
    }
  },

  timerText(key, minutes) {
    const timer = timers[key];
    if (!timer) return `⏱ ${minutes} min`;
    const left = timer.end - Date.now();
    return left > 0 && !timer.fired ? `⏱ ${formatCountdown(left)}` : '⏰ Time’s up';
  },

  enterCook() {
    const view = current();
    if (!view) return;
    view.mode = 'cook';
    view.fix = undefined;
    cancelAi(); // a version still being fetched would throw the cook out of cook mode
    clearAiError();
    // Resume at the first step not ticked off yet.
    const firstOpen = view.recipe.steps.findIndex((_s, i) => !view.doneStep.has(i));
    view.cookIndex = firstOpen === -1 ? 0 : firstOpen;
    // A rewritten method starts on its preparation list, unless the cook is already part-way through.
    if (view.recipe.prep?.length && view.cookIndex === 0) view.cookIndex = -1;
    setKeepAwake(true);
    render();
  },

  exitCook() {
    const view = current();
    if (!view) return;
    view.mode = 'card';
    view.fix = undefined;
    cancelAi(); // a fix being fetched is for a cook session that just ended
    setKeepAwake(false);
    render();
  },

  cookGo(delta) {
    const view = current();
    if (!view) return;
    const last = view.recipe.steps.length - 1;
    if (delta > 0 && view.cookIndex >= 0) view.doneStep.add(view.cookIndex);
    const first = view.recipe.prep?.length ? -1 : 0; // -1 is the preparation screen
    view.cookIndex = Math.min(last, Math.max(first, view.cookIndex + delta));
    view.fix = undefined;
    cancelAi(); // a fix being fetched is for the step we just left
    render();
  },

  openFix() {
    const view = current();
    if (!view) return;
    view.fix = { stepIndex: view.cookIndex, open: true };
    render();
  },

  closeFix() {
    const view = current();
    if (!view) return;
    view.fix = undefined;
    cancelAi();
    render();
  },

  makeVersion(req) {
    void makeVersion(req);
  },

  checkHiddenAllergens() {
    const view = current();
    if (view) void checkHiddenAllergens(view);
  },

  openSwap(i) {
    const view = current();
    if (!view) return;
    view.swappingIndex = i;
    render();
  },

  backToOriginal() {
    const view = current();
    if (view?.base) setCurrent(view.base);
  },

  askFix(problem) {
    const view = current();
    if (!view) return;
    view.fix = { stepIndex: view.cookIndex, open: true };
    void askFix(view, problem);
  },

  copy() {
    const view = current();
    if (!view) return;
    copyText(recipeToMarkdown(view.recipe, { factor: view.factor, system: view.system }), (status) => {
      view.copyStatus = status === 'Copied ✓' ? 'copied' : 'failed';
      render();
      window.clearTimeout(flashHandle);
      flashHandle = window.setTimeout(() => {
        view.copyStatus = undefined;
        render();
      }, 1800);
    });
  },

  print() {
    const view = current();
    if (!view) return;
    const job = { recipe: view.recipe, factor: view.factor, system: view.system };
    void chrome.storage.session.set({ print: job }).then(() => chrome.tabs.create({ url: chrome.runtime.getURL('print.html') }));
  },

  focusAllergen(id) {
    const view = current();
    if (!view) return;
    view.allergenFocus = id;
    render();
  },

  saved(): SavedInfo | undefined {
    const view = current();
    const saved = view && savedFor(view);
    if (!saved) return undefined;
    return { id: saved.id, notes: saved.notes, tags: saved.tags, inShoppingList: saved.id in shopping.recipes, tagHint: ai.tagHint === saved.id };
  },

  save() {
    const view = current();
    if (view) void saveRecipe(view.recipe).then((saved) => tagAndIndex(saved));
  },

  addToShoppingList() {
    const view = current();
    if (!view) return;
    const factor = view.factor;
    void saveRecipe(view.recipe).then(async (saved) => {
      await saveShopping({ ...shopping, recipes: { ...shopping.recipes, [saved.id]: factor } });
      void tagAndIndex(saved);
    });
  },

  setNotes(notes) {
    const view = current();
    const saved = view && savedFor(view);
    if (!saved) return;
    saved.notes = notes; // keep the in-memory copy current so a re-render shows it
    window.clearTimeout(notesHandle);
    notesHandle = window.setTimeout(() => void updateSaved(saved.id, { notes }), 400);
  },

  addTag(raw) {
    const view = current();
    const saved = view && savedFor(view);
    const tag = normaliseTag(raw.replace(/,/g, ''));
    if (!saved || !tag || saved.tags.includes(tag)) return render();
    void updateSaved(saved.id, { tags: [...saved.tags, tag] }).then(() => {
      app.querySelector<HTMLInputElement>('input.tag-input')?.focus();
    });
  },

  removeTag(tag) {
    const view = current();
    const saved = view && savedFor(view);
    if (saved) void updateSaved(saved.id, { tags: saved.tags.filter((t) => t !== tag) });
  },

  get canShare() {
    return canShareNatively();
  },

  share() {
    const view = current();
    if (!view) return;
    const text = recipeShareText(view.recipe, { factor: view.factor, system: view.system });
    void shareText(view.recipe.name, text, (status) => flashShare(view, status));
  },

  whatsapp() {
    const view = current();
    if (view) openWhatsApp(recipeShareText(view.recipe, { factor: view.factor, system: view.system }));
  },

  backToBox() {
    boxView = null;
    render();
  },
};

function toggle(set: Set<number>, i: number): void {
  if (set.has(i)) set.delete(i);
  else set.add(i);
  render();
}

// --------------------------------------------------------------------- sharing

async function shareText(title: string, text: string, report: (status: string) => void): Promise<void> {
  const result = await shareNatively(title, text);
  if (result === 'failed') report('Sharing isn’t available here — try WhatsApp or Copy.');
}

function openWhatsApp(text: string): void {
  void chrome.tabs.create({ url: whatsappUrl(text) });
}

function copyText(text: string, report: (status: string) => void): void {
  navigator.clipboard.writeText(text).then(
    () => report('Copied ✓'),
    () => report('Copy failed'),
  );
}

function flashShare(view: ViewState, status: string): void {
  view.shareStatus = status;
  render();
  window.setTimeout(() => {
    view.shareStatus = undefined;
    render();
  }, 3000);
}

function flashList(status: string): void {
  listStatus = status;
  render();
  window.setTimeout(() => {
    listStatus = undefined;
    render();
  }, 2500);
}

// ------------------------------------------------------------------- helpers

function loadSystem(): UnitSystem {
  try {
    const saved = localStorage.getItem('units');
    if (saved === 'metric' || saved === 'us' || saved === 'original') return saved;
  } catch {
    // fall through
  }
  return 'original';
}

/** Keep the display on in cook mode. chrome.power works whether or not the panel has focus. */
function setKeepAwake(on: boolean): void {
  try {
    if (on) chrome.power.requestKeepAwake('display');
    else chrome.power.releaseKeepAwake();
  } catch {
    // Not available: cooking still works, the screen may just dim.
  }
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

// ---------------------------------------------------------------------- timers

function syncTicker(): void {
  const running = Object.values(timers).some((t) => !t.fired && t.end > Date.now());
  if (running && tickHandle === undefined) tickHandle = window.setInterval(updateTimerButtons, 1000);
  if (!running && tickHandle !== undefined) {
    window.clearInterval(tickHandle);
    tickHandle = undefined;
  }
}

/** Update countdown labels in place, so a tick doesn't rebuild the panel (or steal input focus). */
function updateTimerButtons(): void {
  for (const button of app.querySelectorAll<HTMLButtonElement>('button[data-timer]')) {
    const key = button.dataset['timer'] ?? '';
    const minutes = Number(button.dataset['minutes']);
    const timer = timers[key];
    button.textContent = actions.timerText(key, minutes);
    const finished = timer !== undefined && (timer.fired === true || timer.end <= Date.now());
    button.classList.toggle('running', timer !== undefined && !finished);
    button.classList.toggle('done', finished);
  }
  syncTicker();
}

// ------------------------------------------------------------------------ wire

document.addEventListener('keydown', (e) => {
  if (current()?.mode !== 'cook' || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if (e.key === 'ArrowRight' || e.key === ' ') {
    e.preventDefault();
    actions.cookGo(1);
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    actions.cookGo(-1);
  } else if (e.key === 'Escape') {
    actions.exitCook();
  }
});

function photoFrom(files: FileList | File[] | undefined): File | undefined {
  return files && files.length > 0 ? files[0] : undefined;
}
/** A photo replaces the page recipe, so it is not taken while typing in a field or cooking. */
function photoAllowed(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return false;
  return current()?.mode !== 'cook';
}
document.addEventListener('paste', (e) => {
  const file = photoFrom(e.clipboardData?.files);
  if (!file || !aiReady() || !photoAllowed(e.target)) return;
  e.preventDefault();
  void readPhotoWithGemini(file);
});
// dragover must be cancelled or the browser never fires drop.
document.addEventListener('dragover', (e) => {
  if (aiReady() && e.dataTransfer?.types?.includes('Files') !== false) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  const file = photoFrom(e.dataTransfer?.files);
  if (!file || !aiReady() || !photoAllowed(e.target)) return;
  e.preventDefault();
  void readPhotoWithGemini(file);
});

// Right-click on a web image: the worker leaves a capture in session storage.
let claiming = false;
async function takePendingImage(value: unknown): Promise<void> {
  const pending = value as PendingImage | undefined;
  if (!pending?.dataUrl || claiming) return;
  // The startup read and the change event can both see the same capture: claim it once.
  claiming = true;
  try {
    await chrome.storage.session.remove(PENDING_IMAGE_KEY);
  } finally {
    claiming = false;
  }
  // Opened long after the click (the worker's open() failed): nothing was asked for now.
  if (!(Date.now() - pending.at <= PENDING_IMAGE_MAX_AGE_MS)) return;
  if (current()?.mode === 'cook') return; // never replace a recipe being cooked
  void readPhotoWithGemini(await cropToPart(pending.dataUrl, pending.rect, pending.dpr));
}
chrome.storage.session.onChanged.addListener((changes) => {
  const change = changes[PENDING_IMAGE_KEY];
  if (change?.newValue) void takePendingImage(change.newValue);
});

window.addEventListener('pagehide', () => setKeepAwake(false));

chrome.runtime.onMessage.addListener((message: unknown) => {
  if ((message as { type?: string } | null)?.type !== REFRESH_MESSAGE) return;
  // Clicking the toolbar icon means "this page": switch to it.
  if (tab !== 'page' && current()?.mode !== 'cook') {
    tab = 'page';
    render();
  }
  void readActiveTab(true);
});
chrome.tabs.onActivated.addListener(() => void readActiveTab());
chrome.tabs.onUpdated.addListener((_tabId, info, tabInfo) => {
  if (info.status === 'complete' && tabInfo.active) void readActiveTab();
});

onTimersChanged((next) => {
  timers = next;
  updateTimerButtons();
});

onBoxChanged(() => {
  void Promise.all([loadBox(), loadShopping()]).then(([b, s]) => {
    box = b;
    shopping = s;
    // An opened recipe that was deleted (here or in another window) closes.
    if (boxView && !box.some((item) => item.id === idOf(boxView!.recipe))) {
      boxView = null;
    }
    // While typing notes, our own debounced save lands here. Re-rendering would
    // put back the saved text and drop what was typed since; the screen is
    // already up to date, so leave it.
    if (document.activeElement instanceof HTMLTextAreaElement && document.activeElement.classList.contains('notes')) return;
    renderKeepingFocus();
  });
});

render();
void Promise.all([loadTimers(), loadBox(), loadShopping(), initAi(renderKeepingFocus, () => patchPreview(ai))]).then(([t, b, s]) => {
  timers = t;
  box = b;
  shopping = s;
  render();
  void readActiveTab();
  // The panel may have been opened by the right-click itself, after the capture was stored.
  void chrome.storage.session.get(PENDING_IMAGE_KEY).then((r) => takePendingImage(r[PENDING_IMAGE_KEY]));
});
