import { describe, expect, it } from 'vitest';
import { GeminiError } from '../src/lib/gemini';
import { buildVersion, recipeFromGemini, normaliseDigits } from '../src/lib/geminiRecipe';
import { displayName, idOf } from '../src/lib/boxModel';
import { timerKey } from '../src/lib/timerStore';
import { FIX_PROBLEMS, FIX_SCHEMA, LINE_RULES, fixPrompt, pageTextPrompt, photoPrompt, trimPageText, versionLabel, versionPrompt, VERSION_SCHEMA, type GeminiRecipe } from '../src/lib/prompts';
import { transformLine } from '../src/lib/units';
import { allergensOf } from '../src/lib/allergens';
import { stepTimerMinutes } from '../src/lib/timers';

const full: GeminiRecipe = {
  found: true,
  name: 'Tomato Soup',
  servings: 4,
  yieldText: 'Serves 4',
  prepMinutes: 10,
  cookMinutes: 30,
  totalMinutes: 40,
  ingredients: [{ text: '2 tbsp olive oil' }, { text: '800 g tomatoes' }],
  steps: [
    { section: 'Base', text: 'Heat the oil.' },
    { section: 'Soup', text: 'Simmer for 20 minutes.', timerMinutes: [20] },
  ],
  prep: ['Chop the tomatoes'],
};

describe('recipeFromGemini', () => {
  it('maps a full answer', () => {
    const r = recipeFromGemini(full, { origin: 'page-text', sourceUrl: 'https://x.test/soup', image: 'https://x.test/i.jpg' });
    expect(r.origin).toBe('page-text');
    expect(r.name).toBe('Tomato Soup');
    expect(r.servings).toBe(4);
    expect(r.ingredients).toEqual(['2 tbsp olive oil', '800 g tomatoes']);
    expect(r.steps[1]).toMatchObject({ section: 'Soup', text: 'Simmer for 20 minutes.', timerMinutes: [20] });
    expect(r.sourceUrl).toBe('https://x.test/soup');
    expect(r.image).toBe('https://x.test/i.jpg');
    expect(r.prep).toEqual(['Chop the tomatoes']);
  });

  it('rejects an empty answer', () => {
    for (const bad of [{ ...full, ingredients: [] }, { ...full, steps: [] }]) {
      try {
        recipeFromGemini(bad, {});
        throw new Error('did not throw');
      } catch (e) {
        expect(e).toBeInstanceOf(GeminiError);
        expect((e as GeminiError).code).toBe('bad-answer');
      }
    }
  });

  it('normalises Devanagari digits so the line scales', () => {
    const r = recipeFromGemini({ ...full, ingredients: [{ text: '२ cup प्याज़' }] }, {});
    expect(r.ingredients[0]).toBe('2 cup प्याज़');
    expect(transformLine(r.ingredients[0]!, 2, 'original').startsWith('4 cups')).toBe(true);
    expect(normaliseDigits('१२३ ০৯')).toBe('123 09');
  });

  it('records changed lines against a base', () => {
    const base = recipeFromGemini(full, { origin: 'page-text' });
    const v = recipeFromGemini(
      { ...full, ingredients: [{ text: '2 tbsp olive oil' }, { text: '800 g passata', changed: true, was: '800 g tomatoes' }] },
      { base },
    );
    expect(v.changed).toEqual([{ index: 1, was: '800 g tomatoes' }]);
  });
});

describe('prompts', () => {
  it('trimPageText cuts a 50,000-char string to 40,000', () => {
    expect(trimPageText('a'.repeat(50_000)).length).toBe(40_000);
    expect(trimPageText('a\n\n\n\n\nb')).toBe('a\n\nb');
  });

  it('prompts carry the line rules', () => {
    const req = pageTextPrompt({ title: 'T', url: 'https://x.test', text: 'hello' });
    expect(req.system).toContain(LINE_RULES);
    expect(JSON.stringify(req.parts)).toContain('hello');
  });

  it('photoPrompt sends the image as inline data with the line rules', () => {
    const req = photoPrompt({ mimeType: 'image/png', data: 'AAAA' });
    expect(req.system).toContain(LINE_RULES);
    expect(req.parts.some((p) => 'inlineData' in p && p.inlineData.mimeType === 'image/png' && p.inlineData.data === 'AAAA')).toBe(true);
  });
});

describe('fixPrompt', () => {
  const recipe = {
    name: 'Dal',
    ingredients: ['1 cup toor dal', 'Salt to taste'],
    steps: [{ text: 'Rinse.' }, { text: 'Boil.' }, { text: 'Simmer at 350°F until thick.' }],
  } as unknown as import('../src/lib/recipe').Recipe;

  it('sends the scaled ingredients, the step number and text, and the problem', () => {
    const req = fixPrompt(recipe, { factor: 2, system: 'original' }, 2, 'Too salty');
    const sent = JSON.stringify(req.parts);
    expect(sent).toContain('2 cups toor dal');
    expect(sent).not.toContain('1 cup toor dal');
    expect(sent).toContain('Step 3');
    expect(sent).toContain('Too salty');
    expect(sent).toContain('350°F');
    expect(JSON.stringify(fixPrompt(recipe, { factor: 1, system: 'metric' }, 2, 'x').parts)).toContain('°C');
    expect(req.schema).toBe(FIX_SCHEMA);
  });

  it('lists the six preset problems', () => {
    expect(FIX_PROBLEMS).toEqual(['Too salty', 'Too spicy', 'Burning / sticking', 'Too thick', 'Too runny', 'Split / curdled']);
  });
});

describe('versions', () => {
  const base = {
    name: 'Butter Chicken',
    servings: 4,
    sourceUrl: 'https://x.test/bc',
    image: 'https://x.test/bc.jpg',
    ingredients: ['500 g chicken', '200 ml cream', '2 tbsp butter'],
    steps: [{ text: 'Cook the chicken.' }, { text: 'Add the cream.' }],
    nutrition: { calories: 400 },
  } as unknown as import('../src/lib/recipe').Recipe;
  const answer: GeminiRecipe = {
    name: 'Butter Chicken',
    servings: 4,
    ingredients: [
      { text: '400 g paneer', changed: true, was: '500 g chicken' },
      { text: '200 ml cream' },
      { text: '2 tbsp butter' },
    ],
    steps: [{ text: 'Cook the paneer.', changed: true }, { text: 'Add the cream.' }],
  };

  it('buildVersion diet: variant, changed lines, no nutrition, its own id', () => {
    const v = buildVersion(base, { kind: 'diet', diet: 'Vegetarian' }, { ...answer, name: 'Butter Paneer' });
    expect(v.variant).toEqual({ kind: 'diet', label: 'Vegetarian', request: JSON.stringify({ kind: 'diet', diet: 'Vegetarian' }), baseName: 'Butter Chicken', baseId: idOf(base) });
    expect(v.changed).toEqual([{ index: 0, was: '500 g chicken' }]);
    expect(v.steps[0]?.changed).toBe(true);
    expect(v.nutrition).toBeUndefined();
    expect(v.sourceUrl).toBe('https://x.test/bc');
    expect(v.image).toBe('https://x.test/bc.jpg');
    expect(idOf(v)).not.toBe(idOf(base));
    expect(displayName(v)).toBe('Butter Paneer · Vegetarian');
  });

  it('keeps nutrition for equipment, translate and rewrite; falls back to base servings', () => {
    const noServings = { ...answer, servings: undefined };
    for (const req of [
      { kind: 'equipment', equipment: 'Air fryer' },
      { kind: 'translate', language: 'हिन्दी' },
      { kind: 'rewrite' },
    ] as const) {
      const v = buildVersion(base, req, noServings);
      expect(v.nutrition).toEqual({ calories: 400 });
      expect(v.servings).toBe(4);
    }
    expect(buildVersion(base, { kind: 'swap', index: 1 }, answer).nutrition).toBeUndefined();
  });

  it('labels', () => {
    expect(versionLabel(base, { kind: 'diet', diet: 'Vegan' })).toBe('Vegan');
    expect(versionLabel(base, { kind: 'swap', index: 1 })).toBe('Without cream');
    expect(versionLabel(base, { kind: 'equipment', equipment: 'Air fryer' })).toBe('Air fryer');
    expect(versionLabel(base, { kind: 'translate', language: 'हिन्दी' })).toBe('हिन्दी');
    expect(versionLabel(base, { kind: 'rewrite' })).toBe('Step by step');
  });

  it('versionPrompt swap includes the line and what the cook has', () => {
    const req = versionPrompt(base, { kind: 'swap', index: 1, have: 'yogurt, no cream' });
    const sent = JSON.stringify(req.parts);
    expect(sent).toContain('200 ml cream');
    expect(sent).toContain('yogurt, no cream');
    expect(req.system).toContain(LINE_RULES);
    expect(req.schema).toBe(VERSION_SCHEMA);
    expect(sent).toContain('Cook the chicken.');
  });

  it('versionPrompt covers the other kinds', () => {
    expect(JSON.stringify(versionPrompt(base, { kind: 'diet', diet: 'Jain' }).parts)).toContain('Jain');
    expect(JSON.stringify(versionPrompt(base, { kind: 'equipment', equipment: 'Oven' }).parts)).toContain('Oven');
    expect(JSON.stringify(versionPrompt(base, { kind: 'translate', language: 'Hindi' }).parts)).toContain('Hindi');
    expect(JSON.stringify(versionPrompt(base, { kind: 'rewrite' }).parts)).toContain('prep');
  });

  it('translate: allergens carried over, structured timers, units still convert, no step marks', () => {
    const baseCup = { ...base, ingredients: ['1 cup milk', '200 ml cream', '2 tbsp butter'] };
    const v = buildVersion(baseCup, { kind: 'translate', language: 'Hindi' }, {
      name: 'x',
      ingredients: [{ text: '1 cup दूध' }, { text: '200 ml क्रीम' }, { text: '2 tbsp मक्खन' }],
      steps: [{ text: 'दूध को १५ मिनट पकाएँ।', timerMinutes: [15], changed: true }],
    });
    expect(allergensOf(v)).toEqual(allergensOf(baseCup));
    expect(allergensOf(v).length).toBeGreaterThan(0);
    expect(stepTimerMinutes(v.steps[0]!)).toEqual([15]);
    expect(transformLine(v.ingredients[0]!, 2, 'metric')).toContain('ml');
    expect(v.steps[0]?.changed).toBeUndefined();
  });

  it('rewrite: prep from the answer, ingredients copied from the base', () => {
    const v = buildVersion(base, { kind: 'rewrite' }, {
      name: 'x',
      prep: ['Chop the onion'],
      ingredients: [{ text: '999 g mystery', changed: true, was: 'x' }],
      steps: [{ text: 'Step one.', changed: true }],
    });
    expect(v.prep).toEqual(['Chop the onion']);
    expect(v.ingredients).toEqual(base.ingredients);
    expect(v.changed).toBeUndefined();
    expect(v.steps[0]?.changed).toBe(true);
  });

  it('equipment keeps changed steps and ignores ingredient marks', () => {
    const v = buildVersion(base, { kind: 'equipment', equipment: 'Air fryer' }, answer);
    expect(v.steps[0]?.changed).toBe(true);
    expect(v.changed).toBeUndefined();
  });

  it('a translated version carries the base allergens by line, or says unchecked', () => {
    const baseWithMilk = { ...base, ingredients: ['500 g chicken', '200 ml cream', '2 tbsp butter'] };
    const same = buildVersion(baseWithMilk, { kind: 'translate', language: 'हिन्दी' }, {
      name: 'x', ingredients: [{ text: '500 g मुर्गा' }, { text: '200 ml क्रीम' }, { text: '2 tbsp मक्खन' }], steps: [{ text: 'पकाएँ' }],
    });
    expect(same.allergens?.some((h) => h.id === 'dairy')).toBe(true);
    expect(same.allergensUnchecked).toBeUndefined();
    const fewer = buildVersion(baseWithMilk, { kind: 'translate', language: 'हिन्दी' }, {
      name: 'x', ingredients: [{ text: '500 g मुर्गा' }], steps: [{ text: 'पकाएँ' }],
    });
    expect(fewer.allergensUnchecked).toBe(true);
    expect(fewer.allergens).toEqual([]);
  });

  it('timer keys differ between a base and its version for the same step and minutes', () => {
    const v = buildVersion(base, { kind: 'diet', diet: 'Vegetarian' }, answer);
    expect(timerKey(idOf(base), 0, 10)).not.toBe(timerKey(idOf(v), 0, 10));
  });

  it('two swaps of the same line with different substitutes get different ids', () => {
    const a = buildVersion(base, { kind: 'swap', index: 1, have: 'yogurt' }, answer);
    const b = buildVersion(base, { kind: 'swap', index: 1, have: 'coconut milk' }, answer);
    expect(a.variant?.label).toBe(b.variant?.label);
    expect(a.name).toBe(b.name);
    expect(idOf(a)).not.toBe(idOf(b));
  });

  it('a stacked version with the same name and label as the one under it has its own id', () => {
    const first = buildVersion(base, { kind: 'diet', diet: 'Vegan' }, answer);
    const second = buildVersion(first, { kind: 'diet', diet: 'Vegan' }, answer);
    expect(second.name).toBe(first.name);
    expect(idOf(second)).not.toBe(idOf(first));
    expect(idOf(second)).not.toBe(idOf(base));
  });

  it('translate drops change marks even when every line is flagged; its prompt asks for none', () => {
    const flagged: GeminiRecipe = {
      name: 'x',
      ingredients: [{ text: '500 g a', changed: true, was: '500 g chicken' }, { text: '200 ml b', changed: true, was: '200 ml cream' }, { text: '2 tbsp c', changed: true }],
      steps: [{ text: 'one', changed: true }],
    };
    const v = buildVersion(base, { kind: 'translate', language: 'Hindi' }, flagged);
    expect(v.changed).toBeUndefined();
    expect(JSON.stringify(versionPrompt(base, { kind: 'translate', language: 'Hindi' }))).not.toContain('Mark each ingredient line you changed');
    expect(versionPrompt(base, { kind: 'diet', diet: 'Vegan' }).system).toContain('Mark each ingredient line you changed');
  });

  it('equipment and rewrite keep step marks but no ingredient marks', () => {
    for (const req of [{ kind: 'equipment', equipment: 'Oven' }, { kind: 'rewrite' }] as const) {
      const v = buildVersion(base, req, answer);
      expect(v.changed).toBeUndefined();
      expect(v.steps[0]?.changed).toBe(true);
    }
  });
});
