import { describe, expect, it } from 'vitest';
import { buildVersion, recipeFromGemini } from '../src/lib/geminiRecipe';
import { idOf, linesHash, recipeId } from '../src/lib/boxModel';
import { allergensOf, detectAllergens } from '../src/lib/allergens';
import type { GeminiRecipe } from '../src/lib/prompts';
import type { Recipe } from '../src/lib/recipe';

// Final fix wave: lib-level behaviour.

const answer = (ingredients: string[], name = 'x'): GeminiRecipe => ({
  name,
  ingredients: ingredients.map((text) => ({ text })),
  steps: [{ text: 'Cook.' }],
});
const base = (over: Partial<Recipe> = {}): Recipe => ({
  name: 'Curry',
  ingredients: ['500 g chicken', '200 ml cream'],
  steps: [{ text: 'Cook.' }],
  sourceUrl: 'https://x.test/curry',
  origin: 'jsonld',
  ...over,
});

describe('item 3: photo recipes get their own ids', () => {
  it('two unnamed photo recipes with different ingredients differ; same content agrees', () => {
    const a = recipeFromGemini({ name: '', ingredients: [{ text: '1 cup rice' }], steps: [{ text: 'Boil.' }] }, { origin: 'photo' });
    const b = recipeFromGemini({ name: '', ingredients: [{ text: '2 cup flour' }], steps: [{ text: 'Bake.' }] }, { origin: 'photo' });
    const a2 = recipeFromGemini({ name: '', ingredients: [{ text: '1 cup rice' }], steps: [{ text: 'Boil.' }] }, { origin: 'photo' });
    expect(a.name).toBe('Untitled recipe');
    expect(idOf(a)).not.toBe(idOf(b));
    expect(idOf(a)).toBe(idOf(a2));
  });

  it('a recipe with a source URL keeps its old id (name + URL rules only)', () => {
    const r = base();
    expect(idOf(r)).toBe(idOf({ ...r, ingredients: ['totally different'] }));
    expect(idOf(r)).toBe(recipeId('https://x.test/curry', 'Curry'));
  });

  it('linesHash tracks the ingredient lines', () => {
    expect(linesHash(['a', 'b'])).toBe(linesHash(['a', 'b']));
    expect(linesHash(['a', 'b'])).not.toBe(linesHash(['a', 'c']));
  });
});

describe('item 4: allergens on versions', () => {
  const hindi = base({ ingredients: ['500 g मुर्गा', '200 ml क्रीम'], allergens: [], allergensUnchecked: true });
  it('diet and swap on an unchecked base stay unchecked', () => {
    for (const req of [{ kind: 'diet', diet: 'Low-oil' }, { kind: 'swap', index: 0 }] as const) {
      expect(buildVersion(hindi, req, answer(['500 g मुर्गा', '200 ml क्रीम'])).allergensUnchecked).toBe(true);
    }
  });
  it('diet on a base with carried hits is unchecked too', () => {
    const b = base({ allergens: detectAllergens(['200 ml cream']) });
    expect(buildVersion(b, { kind: 'diet', diet: 'Vegan' }, answer(['200 ml oat cream', 'x'])).allergensUnchecked).toBe(true);
  });
  it('equipment and rewrite carry the base state unchanged', () => {
    for (const req of [{ kind: 'equipment', equipment: 'Oven' }, { kind: 'rewrite' }] as const) {
      const v = buildVersion(hindi, req, answer(['1', '2']));
      expect(v.allergensUnchecked).toBe(true);
      expect(v.allergens).toEqual([]);
    }
    const hits = detectAllergens(['200 ml cream']);
    const b = base({ ingredients: ['200 ml cream'], allergens: hits });
    const v = buildVersion(b, { kind: 'equipment', equipment: 'Oven' }, answer(['200 ml cream']));
    expect(allergensOf(v)).toEqual(hits);
    expect(v.allergensUnchecked).toBeUndefined();
  });
  it('a plain base still detects from lines for diet', () => {
    const v = buildVersion(base(), { kind: 'diet', diet: 'Vegetarian' }, answer(['400 g paneer', '1 cup cream']));
    expect(v.allergensUnchecked).toBeUndefined();
    expect(v.allergens).toBeUndefined();
  });
  it('a Hindi base translated to English detects from the new lines', () => {
    const v = buildVersion(hindi, { kind: 'translate', language: 'English' }, answer(['500 g chicken', '200 g paneer']));
    expect(v.allergensUnchecked).toBeUndefined();
    expect(v.allergens?.some((h) => h.id === 'dairy')).toBe(true);
  });
  it('translate merges carried hits with detected ones per allergen', () => {
    const b = base({ ingredients: ['1 cup milk', '2 eggs'] });
    const v = buildVersion(b, { kind: 'translate', language: 'Hindi' }, answer(['1 cup दूध', '2 अंडे']));
    expect(v.allergens?.map((h) => h.id).sort()).toEqual(['dairy', 'egg']);
    const w = buildVersion(b, { kind: 'translate', language: 'French' }, answer(['1 cup lait', '2 butter']));
    const dairy = w.allergens?.find((h) => h.id === 'dairy');
    expect(dairy?.ingredients.sort()).toEqual([0, 1]);
    expect(w.allergens?.filter((h) => h.id === 'dairy').length).toBe(1);
  });
  it('different line counts: unchecked only when the base had hits or was unchecked', () => {
    const withHits = base({ ingredients: ['1 cup milk', 'salt'] });
    expect(buildVersion(withHits, { kind: 'translate', language: 'Hindi' }, answer(['1 cup दूध'])).allergensUnchecked).toBe(true);
    const clean = base({ ingredients: ['1 cup rice', 'salt'] });
    const v = buildVersion(clean, { kind: 'translate', language: 'Hindi' }, answer(['1 cup चावल']));
    expect(v.allergensUnchecked).toBeUndefined();
    expect(v.allergens).toEqual([]);
  });
});

describe('item 5: equipment keeps the base ingredients', () => {
  it('ignores an edited ingredient line', () => {
    const b = base();
    const v = buildVersion(b, { kind: 'equipment', equipment: 'Air fryer' }, { ...answer(['999 g mystery', '1 ml x']), steps: [{ text: 'Air fry.' }] });
    expect(v.ingredients).toEqual(b.ingredients);
    expect(v.changed).toBeUndefined();
  });
});

describe('item 8: origin of a version', () => {
  it('a JSON-LD base gives a version with no Gemini note', () => {
    const v = buildVersion(base(), { kind: 'diet', diet: 'Vegan' }, answer(['a', 'b']));
    expect(v.origin).toBe('jsonld');
    const w = buildVersion(base({ origin: undefined }), { kind: 'diet', diet: 'Vegan' }, answer(['a', 'b']));
    expect(w.origin).toBeUndefined();
  });
  it('a photo base stays photo', () => {
    expect(buildVersion(base({ origin: 'photo' }), { kind: 'diet', diet: 'Vegan' }, answer(['a', 'b'])).origin).toBe('photo');
  });
});

describe('item 11: empty timerMinutes', () => {
  it('[0] leaves timerMinutes unset so text parsing still works', () => {
    const r = recipeFromGemini({ name: 'x', ingredients: [{ text: '1 cup a' }], steps: [{ text: 'Bake 10 minutes.', timerMinutes: [0] }] }, {});
    expect(r.steps[0]).not.toHaveProperty('timerMinutes');
  });
});
