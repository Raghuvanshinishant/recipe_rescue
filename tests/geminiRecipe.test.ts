import { describe, expect, it } from 'vitest';
import { GeminiError } from '../src/lib/gemini';
import { recipeFromGemini, normaliseDigits } from '../src/lib/geminiRecipe';
import { LINE_RULES, pageTextPrompt, photoPrompt, trimPageText, type GeminiRecipe } from '../src/lib/prompts';
import { transformLine } from '../src/lib/units';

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
