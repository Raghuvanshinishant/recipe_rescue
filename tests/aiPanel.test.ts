// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { yoastGraph } from './fixtures/pages';
import { installFakeChrome, settle } from './helpers/fakeChrome';
import { installFakeGemini } from './helpers/fakeGemini';
import { generate } from '../src/lib/gemini';
import { SETTINGS_KEY } from '../src/lib/geminiStore';
import { ai, cancelAi, runAi } from '../src/sidepanel/ai';

let fake: ReturnType<typeof installFakeChrome>;
let gemini: ReturnType<typeof installFakeGemini>;
const app = () => document.getElementById('app') as HTMLElement;
const text = () => app().textContent ?? '';
const button = (label: string | RegExp) => {
  const found = [...app().querySelectorAll('button')].find((b) =>
    typeof label === 'string' ? b.textContent?.trim() === label : label.test(b.textContent ?? ''),
  );
  if (!found) throw new Error(`no button ${label}; buttons: ${[...app().querySelectorAll('button')].map((b) => b.textContent).join(' | ')}`);
  return found;
};
const click = async (label: string | RegExp) => {
  button(label).click();
  await settle();
};
const stored = () => fake.storage.local.data[SETTINGS_KEY] as { enabled: boolean; apiKey: string };
const useGemini = () => app().querySelector('#ai-enabled') as HTMLInputElement;
const tick = async (on: boolean) => {
  useGemini().checked = on;
  useGemini().dispatchEvent(new Event('change'));
  await settle();
};
const typeKey = async (value: string) => {
  const input = app().querySelector('input[type="password"]') as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('change'));
  await settle();
};

beforeAll(async () => {
  document.body.innerHTML = '<main id="app"></main>';
  fake = installFakeChrome([yoastGraph], 'https://example.com/dal');
  gemini = installFakeGemini();
  await import('../src/sidepanel/main');
  await settle();
});

describe('Gemini settings', () => {
  it('opens settings from the ⚙ tab and turns Gemini on', async () => {
    await click('⚙');
    expect(app().querySelector('h1')?.textContent).toBe('Settings');
    expect(text()).toContain('Your key stays on this computer.');
    expect(text()).toContain("the page's text");
    await tick(true);
    expect(fake.permissions.request).toHaveBeenCalledWith({ origins: ['https://generativelanguage.googleapis.com/*'] });
    expect(stored().enabled).toBe(true);
    expect(useGemini().checked).toBe(true);
  });

  it('permission refused leaves Gemini off', async () => {
    await tick(false);
    expect(stored().enabled).toBe(false);
    fake.permissions.request.mockResolvedValueOnce(false);
    await tick(true);
    expect(stored().enabled).toBe(false);
    expect(useGemini().checked).toBe(false);
    await tick(true); // granted again for the tests below
    expect(stored().enabled).toBe(true);
  });

  it('Test key shows ✓ after a 200 and the bad-key sentence after a 403', async () => {
    await typeKey('  secret-key  ');
    expect(stored().apiKey).toBe('secret-key');
    gemini.replyStatus(200, { name: 'models/x' });
    await click('Test key');
    expect(text()).toContain('✓ Key works');
    gemini.replyStatus(403, {});
    await click('Test key');
    expect(text()).toContain("Gemini didn't accept the API key");
  });

  it('lists the key\'s models in dropdowns, saves a choice, and offers Other…', async () => {
    gemini.modelList([
      { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-embedding-2', displayName: 'Gemini Embedding 2', supportedGenerationMethods: ['embedContent', 'asyncBatchEmbedContent'] },
    ]);
    ai.models = undefined;
    await click('⚙');
    await settle();
    const select = (label: string) => app().querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement;
    expect([...select('Text model').options].map((o) => o.textContent)).toEqual(['Gemini 3.8 Flash', 'Gemini 3.5 Flash-Lite', 'Other…']);
    expect(select('Text model').value).toBe('gemini-3.8-flash');
    expect(select('Embedding model').value).toBe('gemini-embedding-2');

    select('Text model').value = 'gemini-3.5-flash-lite';
    select('Text model').dispatchEvent(new Event('change'));
    await settle();
    expect(fake.storage.local.data[SETTINGS_KEY]).toMatchObject({ textModel: 'gemini-3.5-flash-lite', embedModel: 'gemini-embedding-2' });

    select('Text model').value = '__other__';
    select('Text model').dispatchEvent(new Event('change'));
    await settle();
    const box = app().querySelector('input[aria-label="Text model"]') as HTMLInputElement;
    expect(box.value).toBe('gemini-3.5-flash-lite');
    expect(select('Embedding model')).not.toBeNull();
    expect(fake.storage.local.data[SETTINGS_KEY]).toMatchObject({ textModel: 'gemini-3.5-flash-lite' });

    box.value = 'gemini-custom';
    box.dispatchEvent(new Event('change'));
    await settle();
    expect(fake.storage.local.data[SETTINGS_KEY]).toMatchObject({ textModel: 'gemini-custom' });
  });

  it('keeps a saved model the list lacks, and falls back to text boxes when the list fails', async () => {
    ai.models = undefined;
    await click('⚙');
    await settle();
    const textModel = app().querySelector('select[aria-label="Text model"]') as HTMLSelectElement;
    expect(textModel.value).toBe('gemini-custom');
    expect(textModel.options[0]!.textContent).toBe('gemini-custom (current)');

    gemini.modelList({ status: 500 });
    ai.models = undefined;
    await click('⚙');
    await settle();
    expect(app().querySelector('select')).toBeNull();
    expect((app().querySelector('input[aria-label="Text model"]') as HTMLInputElement).value).toBe('gemini-custom');
    expect(text()).toContain("Couldn't load the model list from Gemini");
    gemini.modelList([]);
  });

  it('opens the key page in a new tab', async () => {
    (app().querySelector('a') as HTMLAnchorElement).click();
    expect(fake.tabs.create).toHaveBeenCalledWith({ url: 'https://aistudio.google.com/apikey' });
  });
});

describe('runAi', () => {
  const job = (signal: AbortSignal) =>
    generate<{ ok: boolean }>({ system: 's', parts: [{ text: 'x' }], schema: { type: 'OBJECT' } }, ai.settings, { signal });

  it('a second job aborts the first', async () => {
    let first: AbortSignal | undefined;
    const a = runAi('one', (signal) => ((first = signal), job(signal)), () => true);
    await settle();
    const b = runAi('two', job, () => true);
    await settle();
    expect(first?.aborted).toBe(true);
    expect(await a).toBeUndefined();
    expect(ai.error).toBeUndefined();
    cancelAi();
    expect(await b).toBeUndefined();
    expect(ai.busy).toBeUndefined();
  });

  it('a job that is no longer valid resolves to undefined and sets no error', async () => {
    gemini.reply({ ok: true });
    let valid = true;
    const p = runAi('stale', job, () => valid);
    valid = false;
    expect(await p).toBeUndefined();
    expect(ai.error).toBeUndefined();
    expect(ai.busy).toBeUndefined();
  });

  it('returns the answer when valid, and shows an error sentence otherwise', async () => {
    gemini.reply({ ok: true });
    expect(await runAi('fine', job, () => true)).toEqual({ ok: true });
    gemini.replyStatus(429, {});
    expect(await runAi('limited', job, () => true)).toBeUndefined();
    expect(ai.error).toContain('free limit');
    cancelAi(); // re-renders without a tab change, which would now clear the error
    await settle();
    expect(app().querySelector('.ai-bar.error')?.textContent).toContain('free limit');
  });

  it('shows the answer under the busy bar while it streams, and a retry note on the second attempt', async () => {
    let finish: (v: string) => void = () => undefined;
    let push: (text: string, attempt: number) => void = () => undefined;
    const p = runAi(
      'streaming',
      (_signal, onText) => {
        push = onText;
        return new Promise<string>((resolve) => (finish = resolve));
      },
      () => true,
    );
    await settle();
    const preview = () => app().querySelector('.ai-preview')?.textContent ?? '';
    expect(preview()).toBe('');
    push('{"name":"Weeknight Dal","ingredients":[{"text":"1 cup toor dal"},{"text":"3 cups wa', 0);
    expect(preview()).toBe(''); // redraws are batched
    await new Promise((r) => setTimeout(r, 150));
    expect(preview()).toContain('Weeknight Dal');
    expect(preview()).toContain('2 ingredients');
    expect(preview()).toContain('3 cups wa');
    expect(preview()).not.toContain('Fixing');
    push('{"name":"Dal"', 1);
    await new Promise((r) => setTimeout(r, 150));
    expect(preview()).toContain("didn't match the format. Fixing it");
    finish('done');
    expect(await p).toBe('done');
    await settle();
    expect(app().querySelector('.ai-preview')).toBeNull();
  });
});

describe('Something went wrong (cook mode)', () => {
  const link = () => [...app().querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Something went wrong?');
  const box = () => app().querySelector('input[placeholder="Or describe it…"]') as HTMLInputElement | null;
  const key = (target: EventTarget, k: string) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

  it('shows the link in cook mode only, and answers a preset problem', async () => {
    await click('This page');
    expect(link()).toBeUndefined();
    await click('👩‍🍳 Cook mode');
    expect(link()).toBeTruthy();
    await click('Something went wrong?');
    expect(box()).toBeTruthy();
    const before = gemini.calls.length;
    gemini.reply({ fix: ['Add a splash of water.', 'Add a pinch of sugar.'], avoidNextTime: 'Salt at the end.' });
    await click('Too salty');
    expect(gemini.calls.length).toBe(before + 1);
    const sent = JSON.stringify(gemini.calls[gemini.calls.length - 1]?.body);
    expect(sent).toContain('Step 1');
    expect(sent).toContain('Too salty');
    expect(text()).toContain('Try this');
    expect(text()).toContain('Add a splash of water.');
    expect(text()).toContain('Next time: Salt at the end.');
  });

  it('moving to another step clears the fix box', async () => {
    key(document, 'ArrowRight');
    await settle();
    expect(text()).toContain('Step 2 of 3');
    expect(text()).not.toContain('Try this');
    expect(box()).toBeNull();
  });

  it('typing in the box does not move the step; Enter sends it; empty does nothing', async () => {
    await click('Something went wrong?');
    const input = box()!;
    key(input, 'ArrowRight');
    await settle();
    expect(text()).toContain('Step 2 of 3');
    const before = gemini.calls.length;
    key(input, 'Enter');
    await settle();
    expect(gemini.calls.length).toBe(before);
    input.value = 'It tastes bitter';
    gemini.reply({ fix: ['Add a little jaggery.', 'Stir well.'] });
    key(input, 'Enter');
    await settle();
    expect(gemini.calls.length).toBe(before + 1);
    expect(JSON.stringify(gemini.calls[gemini.calls.length - 1]?.body)).toContain('It tastes bitter');
    expect(text()).toContain('Add a little jaggery.');
    expect(text()).not.toContain('Next time:');
  });

  it('with Gemini off the usual sentence and a Settings link appear, with no request', async () => {
    await click('Exit ✕');
    await click('⚙');
    await tick(false);
    await click('This page');
    await click('👩‍🍳 Cook mode');
    await click('Something went wrong?');
    const before = gemini.calls.length;
    await click('Too spicy');
    expect(gemini.calls.length).toBe(before);
    expect(text()).toContain('Gemini is off. Turn it on in Settings.');
    expect(button('Settings')).toBeTruthy();
  });
});

describe('Something went wrong: dismissing', () => {
  const key = (target: EventTarget, k: string) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

  it('turns Gemini back on and enters cook mode', async () => {
    await click('Exit ✕');
    await click('⚙');
    await tick(true);
    await click('This page');
    await click('👩‍🍳 Cook mode');
    expect(text()).toContain('Something went wrong?');
  });

  it('✕ closes the box and keeps the step', async () => {
    await click('Something went wrong?');
    gemini.reply({ fix: ['Add water.', 'Stir.'] });
    await click('Too thick');
    expect(text()).toContain('Try this');
    const step = text().match(/Step \d of 3/)?.[0];
    await click('✕');
    expect(text()).not.toContain('Try this');
    expect(app().querySelector('input[placeholder="Or describe it…"]')).toBeNull();
    expect(text()).toContain(step as string);
  });

  it('Exit cancels a pending fix: no bar on the card, no stale answer on re-entry', async () => {
    await click('Something went wrong?');
    await click('Too runny'); // nothing queued: the request stays pending
    expect(ai.busy).toBeTruthy();
    await click('Exit ✕');
    expect(ai.busy).toBeUndefined();
    expect(app().querySelector('.ai-bar')).toBeNull();
    gemini.reply({ fix: ['Stale answer.', 'Stale two.'] });
    await click('👩‍🍳 Cook mode');
    await settle();
    expect(text()).not.toContain('Stale answer.');
    expect(text()).not.toContain('Try this');
    key(document, 'Escape');
  });
});

describe('Recipe versions', () => {
  const dalAnswer = {
    name: 'Weeknight Dal & Rice',
    servings: 4,
    ingredients: [
      { text: '1 cup toor dal' },
      { text: '3 cups water' },
      { text: '½ tsp turmeric' },
      { text: '2 tbsp oil', changed: true, was: '2 tbsp ghee' },
      { text: 'Salt to taste' },
    ],
    steps: [
      { text: 'Rinse the dal until the water runs clear.' },
      { text: 'Pressure cook with water and turmeric for 3 whistles, about 15 minutes.' },
      { text: 'Heat oil, add the tempering and pour over the dal.', changed: true },
    ],
  };
  const bar = () => app().querySelector('.version-bar')?.textContent ?? '';
  const swapButtons = () => app().querySelectorAll('button[aria-label="Swap this ingredient"]');

  it('makes a Vegan version with changed lines, and keeps the scale', async () => {
    gemini.clearQueue();
    await click('This page');
    await click('+');
    await click('+'); // 6 servings on the base
    expect(text()).toContain('6 servings');
    expect(bar()).toBe('');
    gemini.reply(dalAnswer);
    const before = gemini.calls.length;
    await click('Vegan');
    expect(gemini.calls.length).toBe(before + 1);
    expect(bar()).toContain('🌱 Vegan version');
    expect(bar()).toContain('↩ Original');
    expect(text()).toContain('from Weeknight Dal & Rice');
    expect(text()).toContain('− 3 tbsp ghee');
    expect(text()).toContain('+ 3 tbsp oil'); // lines scale with the version (1.5x here)
    expect(app().querySelectorAll('.step.changed').length).toBe(1);
    expect(text()).toContain('6 servings'); // the version keeps the base's scale
    expect(JSON.stringify(gemini.calls[gemini.calls.length - 1]?.body)).toContain('Vegan');
  });

  it('+ scales the version; ↩ Original returns to the base at its own scale', async () => {
    await click('+');
    expect(text()).toContain('7 servings');
    await click('↩ Original');
    expect(bar()).toBe('');
    expect(text()).toContain('6 servings');
    expect(text()).not.toContain('− 3 tbsp ghee');
  });

  it('the same version again is served from the cache', async () => {
    const before = gemini.calls.length;
    await click('Vegan');
    expect(gemini.calls.length).toBe(before);
    expect(bar()).toContain('🌱 Vegan version');
  });

  it('timers on the version do not share keys with the base', async () => {
    const versionKeys = [...app().querySelectorAll('[data-timer]')].map((b) => b.getAttribute('data-timer'));
    await click('↩ Original');
    const baseKeys = [...app().querySelectorAll('[data-timer]')].map((b) => b.getAttribute('data-timer'));
    expect(versionKeys.length).toBeGreaterThan(0);
    expect(versionKeys.filter((k) => baseKeys.includes(k))).toEqual([]);
  });

  it('swaps one ingredient, with what the cook has', async () => {
    expect(swapButtons().length).toBe(5);
    (swapButtons()[3] as HTMLButtonElement).click(); // ghee
    await settle();
    const input = app().querySelector('input[aria-label="What you have instead"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    input.value = 'only butter';
    gemini.reply({ ...dalAnswer, ingredients: dalAnswer.ingredients.map((i) => (i.changed ? { ...i, text: '2 tbsp butter', was: '2 tbsp ghee' } : i)) });
    await click('Swap');
    const sent = JSON.stringify(gemini.calls[gemini.calls.length - 1]?.body);
    expect(sent).toContain('2 tbsp ghee');
    expect(sent).toContain('only butter');
    expect(bar()).toContain('⇄ Without ghee version');
    expect(text()).toContain('+ 3 tbsp butter');
    await click('↩ Original');
  });

  it('a stacked version has the on-screen recipe as its base', async () => {
    gemini.reply(dalAnswer);
    await click('Vegan');
    gemini.reply({ ...dalAnswer, name: 'Weeknight Dal & Rice' });
    await click('Vegan'); // same label on top of a version: its own cache key, its own call
    expect(bar()).toContain('Vegan version');
    await click('↩ Original');
    expect(bar()).toContain('Vegan version'); // back to the first version, not the base
    await click('↩ Original');
    expect(bar()).toBe('');
  });

  it('a version saved to the box lists with its base, and opens without ↩ Original', async () => {
    await click('Vegan');
    await click('☆ Save');
    await click(/^Recipe box/);
    expect(text()).toContain('Weeknight Dal & Rice · Vegan');
    expect(text()).toContain('from Weeknight Dal & Rice');
    await click(/Weeknight Dal & Rice · Vegan/);
    expect(text()).toContain('from Weeknight Dal & Rice');
    expect(bar()).toContain('🌱 Vegan version');
    expect(bar()).not.toContain('↩ Original');
    await click('← Recipe box');
  });

  it('with Gemini off there are no ⇄ buttons and a change shows the off sentence', async () => {
    await click('⚙');
    await tick(false);
    await click('This page');
    expect(swapButtons().length).toBe(0);
    expect([...app().querySelectorAll('summary')].some((x) => x.textContent === '✨ Change')).toBe(true);
    const before = gemini.calls.length;
    await click('Vegetarian');
    expect(gemini.calls.length).toBe(before);
    expect(text()).toContain('Gemini is off. Turn it on in Settings.');
  });
});

describe('Equipment, translate and rewrite', () => {
  const baseAnswer = {
    name: 'Weeknight Dal & Rice',
    servings: 4,
    ingredients: [{ text: '1 cup toor dal' }, { text: '3 cups water' }, { text: '½ tsp turmeric' }, { text: '2 tbsp ghee' }, { text: 'Salt to taste' }],
    steps: [
      { text: 'Rinse the dal until the water runs clear.' },
      { text: 'Pressure cook with water and turmeric for 3 whistles, about 15 minutes.' },
      { text: 'Heat ghee, add the tempering and pour over the dal.' },
    ],
  };
  const bar = () => app().querySelector('.version-bar')?.textContent ?? '';
  const menuItem = (label: string) => [...app().querySelectorAll('.change-menu button')].find((b) => b.textContent === label) as HTMLButtonElement;

  it('turn Gemini back on and open the page', async () => {
    await click('⚙');
    await tick(true);
    await click('This page');
    while (bar()) await click('↩ Original');
    gemini.clearQueue();
    expect(menuItem('Air fryer')).toBeTruthy();
    expect(menuItem('हिन्दी')).toBeTruthy();
    expect(menuItem('English')).toBeTruthy();
    expect(menuItem('Instant Pot')).toBeTruthy();
    expect(menuItem('Rewrite the method')).toBeTruthy();
  });

  it('equipment: changed steps get the class, the timer shows the answer minutes', async () => {
    gemini.reply({
      ...baseAnswer,
      steps: [
        { text: 'Rinse the dal.' },
        { text: 'Air fry the dal for 22 minutes.', changed: true, timerMinutes: [22] },
        { text: 'Pour the tempering over.' },
      ],
    });
    await click('Air fryer');
    expect(bar()).toContain('🍳 Air fryer version');
    expect(app().querySelectorAll('.step.changed').length).toBe(1);
    expect(app().querySelector('.step.changed [data-timer]')?.getAttribute('data-minutes')).toBe('22');
    await click('↩ Original');
  });

  it('translate: Hindi keeps the allergen chips and the structured timers', async () => {
    const chipsBefore = app().querySelectorAll('.chip').length;
    gemini.reply({
      name: 'दाल चावल',
      servings: 4,
      ingredients: [{ text: '1 cup तुअर दाल' }, { text: '3 cups पानी' }, { text: '½ tsp हल्दी' }, { text: '2 tbsp घी' }, { text: 'स्वादanusार नमक' }],
      steps: [{ text: 'दाल धोएँ।' }, { text: '१५ मिनट प्रेशर कुकर में पकाएँ।', timerMinutes: [15] }, { text: 'तड़का डालें।' }],
    });
    await click('हिन्दी');
    expect(bar()).toContain('🌐 हिन्दी version');
    expect(text()).not.toContain('Allergens not checked');
    expect(app().querySelectorAll('.chip').length).toBe(chipsBefore);
    expect(app().querySelector('[data-timer]')?.getAttribute('data-minutes')).toBe('15');
    expect(JSON.stringify(gemini.calls[gemini.calls.length - 1]?.body)).toContain('Hindi');
    await click('↩ Original');
  });

  it('translate with a different line count says allergens were not checked', async () => {
    gemini.reply({ ...baseAnswer, ingredients: baseAnswer.ingredients.slice(0, 3) });
    await click('English');
    expect(text()).toContain('Allergens not checked for this language.');
    expect(text()).not.toContain('No common allergens spotted');
    await click('↩ Original');
  });

  it('translate Other…: an empty input does nothing, a typed language is the label', async () => {
    const before = gemini.calls.length;
    await click('Other…');
    await click('Translate');
    expect(gemini.calls.length).toBe(before);
    const input = app().querySelector('input[aria-label="Other language"]') as HTMLInputElement;
    input.value = 'Tamil';
    gemini.reply(baseAnswer);
    await click('Translate');
    expect(gemini.calls.length).toBe(before + 1);
    expect(JSON.stringify(gemini.calls[gemini.calls.length - 1]?.body)).toContain('Tamil');
    expect(bar()).toContain('Tamil version');
    await click('↩ Original');
  });

  it('rewrite: Before you start on the card, cook mode opens on the prep screen', async () => {
    gemini.reply({
      ...baseAnswer,
      prep: ['Rinse the dal', 'Measure the water'],
      ingredients: [{ text: '9 kg nonsense' }],
      steps: [{ text: 'Cook the dal.', changed: true }, { text: 'Temper it.', changed: true }],
    });
    await click('Rewrite the method');
    expect(bar()).toContain('📝 Step by step version');
    expect(text()).toContain('Before you start');
    expect(text()).toContain('Measure the water');
    expect(text()).not.toContain('nonsense');
    await click('👩‍🍳 Cook mode');
    expect(text()).toContain('Before you start');
    expect(text()).toContain('Rinse the dal');
    expect(text()).not.toContain('Something went wrong?');
    expect((button('← Back') as HTMLButtonElement).disabled).toBe(true);
    await click('Next →');
    expect(text()).toContain('Step 1 of 2');
    expect(text()).toContain('Cook the dal.');
    expect(text()).toContain('Something went wrong?');
    await click('← Back');
    expect(text()).toContain('Before you start');
    await click('Exit ✕');
    await click('↩ Original');
    expect(text()).not.toContain('Before you start');
  });
});

describe('Hidden allergens', () => {
  const answer = {
    name: 'Weeknight Dal & Rice',
    servings: 4,
    ingredients: [{ text: '1 cup toor dal' }, { text: '3 cups water' }, { text: '1 cup store-bought pesto' }, { text: '2 tbsp ghee' }, { text: 'Salt to taste' }],
    steps: [{ text: 'Rinse the dal.' }],
  };
  const bar = () => app().querySelector('.version-bar')?.textContent ?? '';

  it('with Gemini off the button shows the off sentence and sends nothing', async () => {
    await click('⚙');
    await tick(false);
    await click('This page');
    while (bar()) await click('↩ Original');
    const before = gemini.calls.length;
    await click('✨ Check hidden allergens');
    expect(gemini.calls.length).toBe(before);
    expect(text()).toContain('Gemini is off');
  });

  it('press the button: a ✨ chip and the note appear; the same recipe again does not fetch', async () => {
    await click('⚙');
    await tick(true);
    await click('This page');
    gemini.clearQueue();
    expect(text()).not.toContain('marks allergens Gemini found');
    // the page's recipe has no pesto line, so ask about index 1 and a bad index
    gemini.reply({ finds: [{ index: 1, allergen: 'treenut', reason: 'Often has pine nuts.' }, { index: 99, allergen: 'soy', reason: 'nope' }] });
    await click('✨ Check hidden allergens');
    const chip = [...app().querySelectorAll('.chip')].find((c) => c.textContent?.startsWith('✨'));
    expect(chip?.textContent).toBe('✨ Tree nuts?');
    expect(chip?.getAttribute('title')).toContain('Often has pine nuts.');
    expect(text()).toContain("✨ marks allergens Gemini found inside compound ingredients. Gemini's checks are guesses too.");
    expect(text()).toContain('Checked with Gemini');
    expect(text()).not.toContain('Soy');
    const sent = JSON.stringify(gemini.calls[gemini.calls.length - 1]?.body);
    expect(sent).toContain('treenut');
  });

  it('a fresh view of the same recipe re-merges from the cache with no fetch', async () => {
    gemini.clearQueue();
    fake.scripting.executeScript.mockResolvedValueOnce([{ result: { url: 'https://example.com/dal#again', blocks: [yoastGraph] } }]);
    (fake.tabs.onActivated as unknown as { fire(x: unknown): void }).fire({});
    await settle();
    expect(text()).not.toContain('Checked with Gemini');
    const before = gemini.calls.length;
    await click('✨ Check hidden allergens');
    expect(gemini.calls.length).toBe(before);
    expect(text()).toContain('Checked with Gemini');
    expect([...app().querySelectorAll('.chip')].some((c) => c.textContent === '✨ Tree nuts?')).toBe(true);
  });
});
