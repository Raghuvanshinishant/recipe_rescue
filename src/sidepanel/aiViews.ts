import { el } from './dom';
import { aiReady, meaningReady, type AiState } from './ai';
import { FIX_PROBLEMS } from '../lib/prompts';
import { parsePartialJson } from '../lib/schema';
import type { VersionRequest } from '../lib/prompts';
import type { ModelChoice } from '../lib/gemini';
import type { Actions, ViewState } from './views';

export interface SettingsHandlers {
  setEnabled(on: boolean): void;
  setKey(key: string): void;
  setModels(text: string, embed: string): void;
  /** "Other…" chosen in a model dropdown. */
  otherModel(which: 'text' | 'embed'): void;
  checkKey(): void;
  openKeyPage(): void;
  backfill(): void;
  cancelBackfill(): void;
}

export function renderSettings(state: AiState, h: SettingsHandlers): Node[] {
  const m = state.models?.status === 'ready' ? state.models : undefined;
  const text = modelControl('Text model', state.settings.textModel, m && !m.other.text ? m.text : [], () => h.otherModel('text'));
  const embed = modelControl('Embedding model', state.settings.embedModel, m && !m.other.embed ? m.embed : [], () => h.otherModel('embed'));
  const saveModels = () => {
    if (text.value !== OTHER && embed.value !== OTHER) h.setModels(text.value, embed.value);
  };
  text.addEventListener('change', saveModels);
  embed.addEventListener('change', saveModels);

  const toggle = el('input', { attrs: { type: 'checkbox', id: 'ai-enabled' } });
  toggle.checked = state.settings.enabled;
  toggle.addEventListener('change', () => h.setEnabled(toggle.checked));

  const key = el('input', { attrs: { type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Gemini API key' } });
  key.value = state.settings.apiKey;
  key.addEventListener('change', () => h.setKey(key.value));

  return [
    el(
      'section',
      { class: 'settings' },
      el('h1', {}, 'Settings'),
      el('label', { class: 'switch' }, toggle, 'Use Gemini'),
      el(
        'label',
        { class: 'field' },
        'Gemini API key',
        ' ',
        el(
          'a',
          {
            attrs: { href: 'https://aistudio.google.com/apikey' },
            on: {
              click: (e) => {
                e.preventDefault();
                h.openKeyPage();
              },
            },
          },
          'Get a free key',
        ),
        key,
      ),
      el(
        'div',
        {},
        el('button', { on: { click: () => h.checkKey() } }, 'Test key'),
        state.keyStatus ? el('span', { class: 'key-status', attrs: { role: 'status' } }, state.keyStatus) : null,
      ),
      el('label', { class: 'field' }, 'Text model', text),
      el('label', { class: 'field' }, 'Embedding model', embed),
      state.models?.status === 'loading' ? el('p', { class: 'small', attrs: { role: 'status' } }, 'Loading the models your key can use…') : null,
      state.models?.status === 'failed'
        ? el('p', { class: 'small', attrs: { role: 'status' } }, "Couldn't load the model list from Gemini. Type a model name instead.")
        : null,
      renderBackfill(state, h),
      el(
        'p',
        { class: 'note' },
        "When Gemini is on, the recipe (or the page's text, or your photo) and what you asked are sent to Google — only when you press a ✨ button, add a photo (paste, drop or right-click), press Enter to search by meaning, run “Tag and index my saved recipes”, or save a recipe. Your key stays on this computer.",
      ),
    ),
  ];
}

const OTHER = '__other__';

/** A dropdown of the key's models with "Other…" last; a text box when there is no list or "Other…" was chosen. */
function modelControl(label: string, value: string, list: ModelChoice[], onOther: () => void): HTMLInputElement | HTMLSelectElement {
  if (list.length === 0) return el('input', { attrs: { type: 'text', value, 'aria-label': label } });
  const select = el('select', { attrs: { 'aria-label': label } });
  // A saved model the list doesn't offer (typed earlier, or since retired) stays selectable rather than silently changing.
  if (!list.some((c) => c.id === value)) select.append(el('option', { attrs: { value } }, `${value} (current)`));
  for (const c of list) select.append(el('option', { attrs: { value: c.id, title: c.id } }, c.name));
  select.append(el('option', { attrs: { value: OTHER } }, 'Other…'));
  select.value = value;
  select.addEventListener('change', () => {
    if (select.value === OTHER) onOther();
  });
  return select;
}

function renderBackfill(state: AiState, h: Pick<SettingsHandlers, 'backfill' | 'cancelBackfill'>): HTMLElement | null {
  const b = state.backfill;
  // A run in progress keeps its progress and Cancel on screen even if Gemini was just switched off.
  if (!meaningReady() && !b?.running) return null;
  return el(
    'div',
    { class: 'backfill' },
    b?.running
      ? el(
          'p',
          { class: 'small', attrs: { role: 'status' } },
          `Indexing ${b.done} of ${b.total}…`,
          ' · ',
          el('button', { class: 'link', on: { click: h.cancelBackfill } }, 'Cancel'),
        )
      : el('button', { on: { click: h.backfill } }, 'Tag and index my saved recipes'),
    !b?.running && b?.message ? el('p', { class: 'small', attrs: { role: 'status' } }, b.message) : null,
  );
}

const SETTINGS_CODES = new Set(['no-key', 'off', 'bad-key', 'permission']);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const textOf = (line: unknown): string =>
  typeof line === 'string' ? line : line && typeof (line as { text?: unknown }).text === 'string' ? (line as { text: string }).text : '';

/** The answer so far, read from the partial JSON: what it is called, how much has arrived, the line being written. */
export function renderPreview(stream?: { text: string; attempt: number }): HTMLElement {
  const box = el('div', { class: 'ai-preview', attrs: { 'aria-live': 'off' } });
  if (!stream) return box;
  const v = parsePartialJson(stream.text) as Record<string, unknown> | undefined;
  if (stream.attempt > 0) box.append(el('p', { class: 'ai-retry' }, "The first answer didn't match the format. Fixing it…"));
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    if (typeof v.name === 'string' && v.name) box.append(el('p', { class: 'ai-preview-name' }, v.name));
    const counts: string[] = [];
    const ingredients = Array.isArray(v.ingredients) ? v.ingredients : undefined;
    const steps = Array.isArray(v.steps) ? v.steps : undefined;
    const finds = Array.isArray(v.finds) ? v.finds : undefined;
    const fix = Array.isArray(v.fix) ? v.fix : undefined;
    if (ingredients) counts.push(plural(ingredients.length, 'ingredient', 'ingredients'));
    if (steps) counts.push(plural(steps.length, 'step', 'steps'));
    if (finds) counts.push(plural(finds.length, 'hidden allergen', 'hidden allergens'));
    if (counts.length) box.append(el('p', { class: 'small' }, counts.join(' · ')));
    if (fix?.length) box.append(el('ul', {}, ...fix.map((f) => el('li', {}, textOf(f)))));
    const latest = textOf(steps?.length ? steps[steps.length - 1] : ingredients?.[ingredients.length - 1]);
    if (latest) box.append(el('p', { class: 'ai-preview-line' }, latest));
  }
  box.append(el('p', { class: 'small muted' }, `${stream.text.length} characters received`));
  return box;
}

/** Swaps in a fresh preview without re-rendering the panel (called every 100 ms while an answer streams). */
export function patchPreview(state: AiState): void {
  document.querySelector('.ai-preview')?.replaceWith(renderPreview(state.busy?.stream));
}

export function renderBusy(state: AiState, cancel: () => void, openSettings: () => void = () => undefined, dismiss: () => void = () => undefined): HTMLElement | null {
  if (state.busy) {
    return el(
      'div',
      { class: 'ai-busy' },
      el(
        'div',
        { class: 'ai-bar', attrs: { role: 'status' } },
        el('span', {}, `Asking Gemini… · ${state.busy.label}`, el('span', { attrs: { 'aria-hidden': 'true' } }, ' · ')),
        el('button', { on: { click: cancel } }, 'Cancel'),
      ),
      renderPreview(state.busy.stream),
    );
  }
  if (state.error) {
    return el(
      'div',
      { class: 'ai-bar error', attrs: { role: 'alert' } },
      el('span', {}, state.error),
      state.errorCode && SETTINGS_CODES.has(state.errorCode) ? el('button', { on: { click: openSettings } }, 'Settings') : null,
      el('button', { class: 'link', attrs: { 'aria-label': 'Dismiss' }, on: { click: dismiss } }, '✕'),
    );
  }
  return null;
}

export function renderPinnedBar(close: () => void): HTMLElement {
  return el(
    'div',
    { class: 'pinned-bar' },
    el('span', {}, '📷 From photo'),
    el('button', { attrs: { 'aria-label': 'Close photo recipe' }, on: { click: close } }, '✕'),
  );
}

/** The cook-mode "Something went wrong?" box. Shown under every real step. */
export function renderFix(s: ViewState, a: Pick<Actions, 'openFix' | 'askFix' | 'closeFix'>): HTMLElement {
  const fix = s.fix && s.fix.stepIndex === s.cookIndex ? s.fix : undefined;
  if (!fix?.open) {
    return el('p', { class: 'fix' }, el('button', { class: 'link', on: { click: a.openFix } }, 'Something went wrong?'));
  }
  const input = el('input', { attrs: { type: 'text', placeholder: 'Or describe it…', 'aria-label': 'Describe the problem' } });
  const send = () => {
    const problem = input.value.trim();
    if (problem) a.askFix(problem);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      send();
    }
  });
  return el(
    'div',
    { class: 'fix' },
    el('button', { class: 'link', attrs: { 'aria-label': 'Close' }, on: { click: a.closeFix } }, '✕'),
    el(
      'div',
      { class: 'fix-problems' },
      ...FIX_PROBLEMS.map((p) => el('button', { on: { click: () => a.askFix(p) } }, p)),
    ),
    el('div', { class: 'fix-free' }, input, el('button', { on: { click: send } }, 'Ask')),
    fix.answer
      ? el(
          'div',
          { class: 'fix-answer', attrs: { role: 'status' } },
          el('h2', {}, 'Try this'),
          el('ol', {}, ...fix.answer.fix.map((f) => el('li', {}, f))),
          fix.answer.avoidNextTime ? el('p', { class: 'muted' }, `Next time: ${fix.answer.avoidNextTime}`) : null,
        )
      : null,
  );
}

// ------------------------------------------------------------------ versions

const VERSION_EMOJI = { diet: '🌱', swap: '⇄', equipment: '🍳', translate: '🌐', rewrite: '📝' } as const;
const DIETS = ['Vegetarian', 'Vegan', 'Jain', 'Low-oil'] as const;
const EQUIPMENT = ['Air fryer', 'Pressure cooker', 'Instant Pot', 'Oven', 'Stovetop'] as const;

/** "✨ Change": always shown, so a Gemini-off press can say why nothing happened. */
export function renderChangeMenu(a: Pick<Actions, 'makeVersion'>): HTMLElement {
  const pick = (req: VersionRequest, label: string) => el('button', { on: { click: () => a.makeVersion(req) } }, label);
  return el(
    'details',
    { class: 'change-menu' },
    el('summary', {}, '✨ Change'),
    el(
      'details',
      { class: 'change-group' },
      el('summary', {}, 'Diet'),
      el('div', { class: 'change-items' }, ...DIETS.map((diet) => pick({ kind: 'diet', diet }, diet))),
    ),
    el(
      'details',
      { class: 'change-group' },
      el('summary', {}, 'Equipment'),
      el('div', { class: 'change-items' }, ...EQUIPMENT.map((equipment) => pick({ kind: 'equipment', equipment }, equipment))),
    ),
    el(
      'details',
      { class: 'change-group' },
      el('summary', {}, 'Translate'),
      el(
        'div',
        { class: 'change-items' },
        pick({ kind: 'translate', language: 'Hindi' }, 'हिन्दी'),
        pick({ kind: 'translate', language: 'English' }, 'English'),
        renderOtherLanguage(a),
      ),
    ),
    pick({ kind: 'rewrite' }, 'Rewrite the method'),
    aiReady() ? el('p', { class: 'hint' }, 'To swap an ingredient, tap ⇄ beside it.') : null,
  );
}

/** "Other…": a button that opens a language field; an empty field does nothing. */
function renderOtherLanguage(a: Pick<Actions, 'makeVersion'>): HTMLElement {
  const input = el('input', { attrs: { type: 'text', placeholder: 'Language', 'aria-label': 'Other language' } });
  const send = () => {
    const language = input.value.trim();
    if (language) a.makeVersion({ kind: 'translate', language });
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      send();
    }
  });
  const form = el('div', { class: 'other-language' }, input, el('button', { on: { click: send } }, 'Translate'));
  form.hidden = true;
  const open = el('button', {
    on: {
      click: () => {
        form.hidden = !form.hidden;
        if (!form.hidden) input.focus();
      },
    },
  }, 'Other…');
  return el('div', {}, open, form);
}

/** Top of a version: what it is, where it came from, and the way back when the base is still open. */
export function renderVersionBar(s: ViewState, a: Pick<Actions, 'backToOriginal'>): HTMLElement | null {
  const v = s.recipe.variant;
  if (!v) return null;
  return el(
    'div',
    { class: 'version-bar' },
    el('span', {}, `${VERSION_EMOJI[v.kind]} ${v.label} version`),
    s.base ? el('button', { class: 'link', on: { click: a.backToOriginal } }, '↩ Original') : null,
    el('p', { class: 'muted small' }, `from ${v.baseName}`),
  );
}

export function renderSwapForm(i: number, a: Pick<Actions, 'makeVersion' | 'openSwap'>): HTMLElement {
  const input = el('input', {
    attrs: { type: 'text', placeholder: 'What you have instead (optional)', 'aria-label': 'What you have instead' },
  });
  const form = el(
    'form',
    {
      class: 'swap-form',
      on: {
        submit: (e) => {
          e.preventDefault();
          const have = input.value.trim();
          a.makeVersion(have ? { kind: 'swap', index: i, have } : { kind: 'swap', index: i });
        },
      },
    },
    input,
    el('button', { attrs: { type: 'submit' } }, 'Swap'),
    el('button', { class: 'link', attrs: { type: 'button' }, on: { click: () => a.openSwap(null) } }, 'Cancel'),
  );
  queueMicrotask(() => input.focus());
  return form;
}
