import { ALLERGEN_DISCLAIMER, GEMINI_ALLERGEN_NOTE, type AllergenHit, type AllergenId } from '../lib/allergens';
import { nutritionFacts } from '../lib/nutrition';
import { formatQuantity } from '../lib/quantity';
import { caloriesLine, presentIngredients, presentSteps, servingsLabel, timesLine, type Presentation } from '../lib/present';
import type { Recipe, RecipeStep } from '../lib/recipe';
import { scalableIngredient } from '../lib/scale';
import { stepTimerMinutes } from '../lib/timers';
import { timerKey } from '../lib/timerStore';
import { transformLine, type UnitSystem } from '../lib/units';
import { el } from './dom';
import { renderChangeMenu, renderFix, renderSwapForm, renderVersionBar } from './aiViews';
import { aiReady } from './ai';
import { idOf } from '../lib/boxModel';
import type { FixAnswer, VersionRequest } from '../lib/prompts';

export interface ViewState {
  recipe: Recipe;
  factor: number;
  system: UnitSystem;
  haveIngredient: Set<number>;
  doneStep: Set<number>;
  mode: 'card' | 'cook';
  cookIndex: number;
  /** Ingredient whose "I have…" form is open. */
  scalingIndex: number | null;
  /** Ingredient whose "swap it" form is open. */
  swappingIndex: number | null;
  /** The view this version was made from; ↩ Original returns to it. Absent on a base or a box-opened version. */
  base?: ViewState;
  scaleError?: string;
  copyStatus?: 'copied' | 'failed';
  /** Detected once per recipe from the original ingredient lines. */
  allergens: AllergenHit[];
  /** Allergen chip that is highlighting its ingredients. */
  allergenFocus: AllergenId | null;
  /** True once Gemini's hidden-allergen finds are merged into `allergens`. */
  allergensChecked?: boolean;
  /** Where the recipe came from: the open page, or the recipe box (offline). */
  origin: 'page' | 'box';
  shareStatus?: string;
  /** Cook mode "Something went wrong?" box for the step on screen. Cleared on every step change. */
  fix?: { stepIndex: number; open: boolean; answer?: FixAnswer };
}

/** The saved copy of the recipe on screen, if it is in the box. */
export interface SavedInfo {
  id: string;
  notes: string;
  tags: string[];
  inShoppingList: boolean;
  /** Tagging with Gemini just failed: show a short hint. */
  tagHint?: boolean;
}

export interface Actions {
  stepServings(delta: 1 | -1): void;
  resetScale(): void;
  setSystem(system: UnitSystem): void;
  toggleIngredient(i: number): void;
  toggleStep(i: number): void;
  openScale(i: number | null): void;
  applyScale(i: number, have: string): void;
  toggleTimer(stepIndex: number, minutes: number): void;
  timerText(key: string, minutes: number): string;
  enterCook(): void;
  exitCook(): void;
  cookGo(delta: 1 | -1): void;
  openFix(): void;
  askFix(problem: string): void;
  closeFix(): void;
  makeVersion(req: VersionRequest): void;
  openSwap(i: number | null): void;
  backToOriginal(): void;
  copy(): void;
  print(): void;
  focusAllergen(id: AllergenId | null): void;
  checkHiddenAllergens(): void;
  saved(): SavedInfo | undefined;
  save(): void;
  addToShoppingList(): void;
  setNotes(notes: string): void;
  addTag(tag: string): void;
  removeTag(tag: string): void;
  share(): void;
  whatsapp(): void;
  canShare: boolean;
  backToBox(): void;
}

const presentation = (s: ViewState): Presentation => ({ factor: s.factor, system: s.system });

// ------------------------------------------------------------------ card view

export function renderCard(s: ViewState, a: Actions): Node[] {
  const saved = a.saved();
  const parts: Array<Node | null> = [
    s.origin === 'box' ? el('button', { class: 'link back', on: { click: a.backToBox } }, '← Recipe box') : null,
    s.recipe.variant ? renderVersionBar(s, a) : null,
    renderHeader(s.recipe),
    renderControls(s, a, saved),
    saved ? renderNotes(saved, a) : null,
    renderFacts(s, a),
    renderIngredients(s, a),
    s.recipe.prep?.length ? renderPrep(s.recipe.prep) : null,
    renderSteps(s, a),
  ];
  return parts.filter((node): node is Node => node !== null);
}

function renderNotes(saved: SavedInfo, a: Actions): HTMLElement {
  const notes = el('textarea', {
    class: 'notes',
    attrs: { rows: '3', placeholder: 'Your notes — “used half the chilli”, “3 whistles is enough”…', 'aria-label': 'Your notes' },
    on: { input: (e) => a.setNotes((e.target as HTMLTextAreaElement).value) },
  });
  notes.value = saved.notes;

  const tagInput = el('input', {
    class: 'tag-input',
    attrs: { type: 'text', placeholder: 'Add a tag…', 'aria-label': 'Add a tag' },
    on: {
      keydown: (e) => {
        const input = e.target as HTMLInputElement;
        if ((e.key === 'Enter' || e.key === ',') && input.value.trim()) {
          e.preventDefault();
          a.addTag(input.value);
        }
      },
    },
  });

  return el(
    'section',
    { class: 'mine' },
    el('h2', {}, 'Your notes'),
    notes,
    el(
      'div',
      { class: 'tags' },
      ...saved.tags.map((tag) =>
        el(
          'span',
          { class: 'tag' },
          `#${tag}`,
          el('button', { class: 'tag-remove', attrs: { 'aria-label': `Remove tag ${tag}` }, on: { click: () => a.removeTag(tag) } }, '×'),
        ),
      ),
      tagInput,
      saved.tagHint ? el('span', { class: 'muted small', attrs: { role: 'status' } }, "Couldn't tag") : null,
    ),
  );
}

function renderFacts(s: ViewState, a: Actions): HTMLElement {
  const { nutrition } = s.recipe;
  const calories = caloriesLine(s.recipe, s.factor);
  const macros = nutrition ? nutritionFacts(nutrition) : [];

  const nutritionBlock =
    calories || macros.length
      ? el(
          'div',
          { class: 'nutrition' },
          calories ? el('p', { class: 'calories' }, calories) : null,
          nutrition?.servingSize ? el('p', { class: 'hint' }, `One serving: ${nutrition.servingSize}`) : null,
          macros.length
            ? el('ul', { class: 'macros' }, ...macros.map((m) => el('li', {}, el('span', { class: 'muted' }, m.label), ` ${m.value}`)))
            : null,
          el('p', { class: 'hint' }, 'Per serving, as published by the page.'),
        )
      : el('p', { class: 'muted small' }, 'This page publishes no nutrition information.');

  const chips = s.allergens.map((hit) => {
    const focused = s.allergenFocus === hit.id;
    const lines = hit.ingredients.map((i) => s.recipe.ingredients[i]).filter(Boolean).join('\n');
    const reasons = Object.values(hit.reasons ?? {}).join('\n');
    // A find merged into a name-based chip has reasons but no `source`; it is still Gemini's.
    const gemini = hit.source === 'gemini' || Object.keys(hit.reasons ?? {}).length > 0;
    return el(
      'button',
      {
        class: `chip ${hit.level}${focused ? ' focused' : ''}`,
        attrs: { 'aria-pressed': String(focused), title: `Found in:\n${lines}${reasons ? `\n\n✨ ${reasons}` : ''}` },
        on: { click: () => a.focusAllergen(focused ? null : hit.id) },
      },
      `${gemini ? '✨ ' : ''}${hit.level === 'possible' ? `${hit.label}?` : hit.label}`,
    );
  });

  const allergenBlock = el(
    'div',
    { class: 'allergens' },
    el('p', { class: 'facts-label' }, 'Allergens'),
    s.recipe.allergensUnchecked
      ? el('p', { class: 'muted small' }, 'Allergens not checked for this language.')
      : chips.length
        ? el('div', { class: 'chips' }, ...chips)
        : el('p', { class: 'muted small' }, 'No common allergens spotted in the ingredient names.'),
    s.allergens.some((h) => h.level === 'possible')
      ? el('p', { class: 'hint' }, '“?” means it often contains it — oats, hing and stock cubes can carry gluten.')
      : null,
    s.allergens.some((h) => h.source === 'gemini' || Object.keys(h.reasons ?? {}).length > 0) ? el('p', { class: 'hint' }, GEMINI_ALLERGEN_NOTE) : null,
    el('p', { class: 'hint' }, ALLERGEN_DISCLAIMER),
    // The carried hits of a translated version can't be matched to its lines, so no check there.
    s.recipe.allergensUnchecked
      ? null
      : el(
          'button',
          {
            class: 'link',
            attrs: s.allergensChecked ? { disabled: '' } : {},
            on: { click: () => a.checkHiddenAllergens() },
          },
          s.allergensChecked ? 'Checked with Gemini' : '✨ Check hidden allergens',
        ),
  );

  return el('section', { class: 'facts' }, el('h2', {}, 'At a glance'), nutritionBlock, allergenBlock);
}

function renderHeader(recipe: Recipe): HTMLElement {
  const times = timesLine(recipe);
  return el(
    'header',
    { class: 'recipe-header' },
    recipe.image ? el('img', { attrs: { src: recipe.image, alt: '', loading: 'lazy' } }) : null,
    el('h1', {}, recipe.name),
    times ? el('p', { class: 'meta' }, times) : null,
    recipe.origin === 'page-text' || recipe.origin === 'photo' ? el('p', { class: 'hint' }, 'Read by Gemini — check quantities') : null,
    recipe.sourceUrl
      ? el('a', { class: 'source', attrs: { href: recipe.sourceUrl, target: '_blank', rel: 'noopener' } }, hostOf(recipe.sourceUrl))
      : null,
  );
}

function renderControls(s: ViewState, a: Actions, saved: SavedInfo | undefined): HTMLElement {
  const label = servingsLabel(s.recipe, s.factor) ?? (s.recipe.yieldText ? `Makes ${s.recipe.yieldText}` : 'Scale ×1');

  const stepper = el(
    'div',
    { class: 'stepper', attrs: { role: 'group', 'aria-label': 'Scale' } },
    el('button', { attrs: { 'aria-label': 'Scale down' }, on: { click: () => a.stepServings(-1) } }, '−'),
    el('span', {}, label),
    el('button', { attrs: { 'aria-label': 'Scale up' }, on: { click: () => a.stepServings(1) } }, '+'),
    s.factor !== 1 ? el('button', { class: 'link', on: { click: a.resetScale } }, 'Reset') : null,
  );

  const select = el(
    'select',
    { attrs: { 'aria-label': 'Units' }, on: { change: (e) => a.setSystem((e.target as HTMLSelectElement).value as UnitSystem) } },
    ...(['original', 'metric', 'us'] as const).map((value) => {
      const option = el('option', { attrs: { value } }, value === 'us' ? 'US' : value === 'metric' ? 'Metric' : 'Original');
      option.selected = value === s.system;
      return option;
    }),
  );

  const copyLabel = s.copyStatus === 'copied' ? 'Copied ✓' : s.copyStatus === 'failed' ? 'Copy failed' : 'Copy';
  const actions = el(
    'div',
    { class: 'actions' },
    el('button', { class: 'primary', on: { click: a.enterCook } }, '👩‍🍳 Cook mode'),
    saved
      ? el('button', { class: 'done', attrs: { disabled: '', title: 'In your recipe box' } }, '★ Saved')
      : el('button', { on: { click: a.save } }, '☆ Save'),
    saved?.inShoppingList
      ? el('button', { class: 'done', attrs: { disabled: '', title: 'On your shopping list' } }, '✓ On list')
      : el('button', { attrs: { title: 'Saves the recipe and adds it, at this scale, to your shopping list' }, on: { click: a.addToShoppingList } }, '+ Shopping list'),
  );

  const sharing = el(
    'div',
    { class: 'actions secondary' },
    a.canShare ? el('button', { on: { click: a.share } }, 'Share…') : null,
    el('button', { on: { click: a.whatsapp } }, 'WhatsApp'),
    el('button', { on: { click: a.copy } }, copyLabel),
    el('button', { on: { click: a.print } }, 'Print'),
    s.shareStatus ? el('span', { class: 'muted small' }, s.shareStatus) : null,
  );

  return el('div', { class: 'controls' }, el('div', { class: 'row' }, stepper, select), actions, sharing, renderChangeMenu(a));
}

function renderIngredients(s: ViewState, a: Actions): HTMLElement {
  const shown = presentIngredients(s.recipe, presentation(s));
  if (!shown.length) return section('Ingredients', el('p', { class: 'muted' }, 'This page lists no ingredients.'));

  const focus = s.allergenFocus ? s.allergens.find((h) => h.id === s.allergenFocus) : undefined;

  const items = s.recipe.ingredients.map((original, i) => {
    const scalable = scalableIngredient(original);
    const classes = [s.haveIngredient.has(i) ? 'checked' : '', focus?.ingredients.includes(i) ? 'allergen-hit' : ''];
    const change = s.recipe.changed?.find((c) => c.index === i);
    const wasLine = change?.was ? transformLine(change.was, s.factor, s.system) : undefined;
    const li = el(
      'li',
      { class: classes.filter(Boolean).join(' ') },
      wasLine ? el('div', { class: 'was' }, `− ${wasLine}`) : null,
      el(
        'div',
        { class: `ingredient${change ? ' changed' : ''}` },
        el('label', {}, checkbox(s.haveIngredient.has(i), () => a.toggleIngredient(i)), `${change ? '+ ' : ''}${shown[i] ?? original}`),
        aiReady()
          ? el(
              'button',
              {
                class: 'icon',
                attrs: { title: 'Make the recipe without this ingredient', 'aria-label': 'Swap this ingredient' },
                on: { click: () => a.openSwap(s.swappingIndex === i ? null : i) },
              },
              '⇄',
            )
          : null,
        scalable
          ? el(
              'button',
              {
                class: 'icon',
                attrs: { title: 'Scale the recipe to how much of this you have', 'aria-label': 'Scale from this ingredient' },
                on: { click: () => a.openScale(s.scalingIndex === i ? null : i) },
              },
              '⚖',
            )
          : null,
      ),
    );
    if (scalable && s.scalingIndex === i) li.append(renderScaleForm(i, scalable.amount, scalable.unitLabel, s.scaleError, a));
    if (s.swappingIndex === i) li.append(renderSwapForm(i, a));
    return li;
  });
  return section('Ingredients', el('ul', { class: 'ingredients' }, ...items));
}

function renderPrep(prep: string[]): HTMLElement {
  return section('Before you start', el('ul', { class: 'prep' }, ...prep.map((p) => el('li', {}, p))));
}

function renderScaleForm(i: number, amount: number, unitLabel: string, error: string | undefined, a: Actions): HTMLElement {
  const input = el('input', {
    attrs: { type: 'text', inputmode: 'decimal', placeholder: formatQuantity(amount), 'aria-label': 'Amount you have', size: '6' },
  });
  const form = el(
    'form',
    {
      class: 'scale-form',
      on: {
        submit: (e) => {
          e.preventDefault();
          a.applyScale(i, input.value);
        },
      },
    },
    el('span', {}, 'I have'),
    input,
    el('span', {}, unitLabel),
    el('button', { attrs: { type: 'submit' } }, 'Scale'),
    el('p', { class: error ? 'hint error' : 'hint' }, error ?? `The recipe uses ${formatQuantity(amount)} ${unitLabel}.`),
  );
  queueMicrotask(() => input.focus());
  return form;
}

function renderSteps(s: ViewState, a: Actions): HTMLElement {
  const steps = presentSteps(s.recipe, presentation(s));
  if (!steps.length) return section('Method', el('p', { class: 'muted' }, 'This page lists no steps.'));

  const items: HTMLElement[] = [];
  let currentSection: string | undefined;
  steps.forEach((step, i) => {
    if (step.section && step.section !== currentSection) {
      currentSection = step.section;
      items.push(el('li', { class: 'section-heading', attrs: { 'aria-hidden': 'true' } }, step.section));
    }
    items.push(
      el(
        'li',
        { class: `step${s.doneStep.has(i) ? ' checked' : ''}${step.changed ? ' changed' : ''}` },
        el('label', {}, checkbox(s.doneStep.has(i), () => a.toggleStep(i)), step.text),
        timerButtons(s, a, i, step),
      ),
    );
  });
  return section('Method', el('ol', { class: 'steps' }, ...items));
}

// ------------------------------------------------------------------ cook mode

export function renderCook(s: ViewState, a: Actions): Node[] {
  const steps = presentSteps(s.recipe, presentation(s));
  const total = steps.length;
  if (s.cookIndex < 0 && s.recipe.prep?.length) return renderCookPrep(s, a);
  const step = steps[s.cookIndex];
  if (!step) return [el('p', { class: 'muted' }, 'This recipe has no steps.'), el('button', { on: { click: a.exitCook } }, 'Back')];

  const isLast = s.cookIndex === total - 1;
  return [
    el(
      'div',
      { class: 'cook' },
      el(
        'div',
        { class: 'cook-top' },
        el('span', { class: 'muted' }, `Step ${s.cookIndex + 1} of ${total}`),
        el('button', { class: 'link', on: { click: a.exitCook } }, 'Exit ✕'),
      ),
      el('div', { class: 'progress', attrs: { 'aria-hidden': 'true' } }, el('div', { attrs: { style: `width:${((s.cookIndex + 1) / total) * 100}%` } })),
      step.section ? el('p', { class: 'cook-section' }, step.section) : null,
      el('p', { class: 'cook-step' }, step.text),
      timerButtons(s, a, s.cookIndex, step),
      el(
        'div',
        { class: 'cook-nav' },
        el('button', { attrs: s.cookIndex === 0 && !s.recipe.prep?.length ? { disabled: '' } : {}, on: { click: () => a.cookGo(-1) } }, '← Back'),
        el('button', { class: 'primary', on: { click: isLast ? a.exitCook : () => a.cookGo(1) } }, isLast ? 'Done ✓' : 'Next →'),
      ),
      renderFix(s, a),
      el('p', { class: 'hint' }, 'Keys: ← → to move, Esc to exit. Screen stays on while cooking.'),
    ),
  ];
}

/** Step 0 of cook mode: the preparation list. No fix link here, there is nothing to go wrong yet. */
function renderCookPrep(s: ViewState, a: Actions): Node[] {
  return [
    el(
      'div',
      { class: 'cook' },
      el(
        'div',
        { class: 'cook-top' },
        el('span', { class: 'muted' }, 'Before you start'),
        el('button', { class: 'link', on: { click: a.exitCook } }, 'Exit ✕'),
      ),
      el('ul', { class: 'cook-prep' }, ...(s.recipe.prep ?? []).map((p) => el('li', {}, p))),
      el(
        'div',
        { class: 'cook-nav' },
        el('button', { attrs: { disabled: '' } }, '← Back'),
        el('button', { class: 'primary', on: { click: () => a.cookGo(1) } }, 'Next →'),
      ),
      el('p', { class: 'hint' }, 'Keys: ← → to move, Esc to exit. Screen stays on while cooking.'),
    ),
  ];
}

// ------------------------------------------------------------------- helpers

function timerButtons(s: ViewState, a: Actions, stepIndex: number, step: RecipeStep): HTMLElement | null {
  const minutes = stepTimerMinutes(step);
  if (!minutes.length) return null;
  return el(
    'div',
    { class: 'timers' },
    ...minutes.map((m) => {
      const key = timerKey(idOf(s.recipe), stepIndex, m);
      return el(
        'button',
        { class: 'timer', attrs: { 'data-timer': key, 'data-minutes': String(m) }, on: { click: () => a.toggleTimer(stepIndex, m) } },
        a.timerText(key, m),
      );
    }),
  );
}

function section(title: string, body: HTMLElement): HTMLElement {
  return el('section', {}, el('h2', {}, title), body);
}

function checkbox(checked: boolean, onChange: () => void): HTMLInputElement {
  const box = el('input', { attrs: { type: 'checkbox' }, on: { change: onChange } });
  box.checked = checked;
  return box;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
