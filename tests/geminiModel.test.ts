import { describe, expect, it } from 'vitest';
import { detectAllergens, allergensOf, type AllergenHit } from '../src/lib/allergens';
import { displayName, idOf, recipeId } from '../src/lib/boxModel';
import type { Recipe, Variant } from '../src/lib/recipe';
import { findTimerMinutes, stepTimerMinutes } from '../src/lib/timers';

const base: Recipe = { name: 'Dal', sourceUrl: 'https://example.com/dal', ingredients: [], steps: [] };
const variant = (label: string): Variant => ({ kind: 'diet', label, request: `diet:${label}`, baseName: 'Dal', baseId: recipeId(base.sourceUrl, base.name) });

describe('idOf', () => {
  it('keeps existing ids', () => {
    expect(idOf(base)).toBe(recipeId('https://example.com/dal', 'Dal'));
  });
  it('gives each version its own id', () => {
    const vegan = idOf({ ...base, variant: variant('Vegan') });
    const jain = idOf({ ...base, variant: variant('Jain') });
    expect(new Set([idOf(base), vegan, jain]).size).toBe(3);
  });
});

describe('displayName', () => {
  it('names a version after its base and label', () => {
    expect(displayName({ ...base, name: 'Butter Paneer', variant: variant('Vegetarian') })).toBe('Butter Paneer · Vegetarian');
    expect(displayName(base)).toBe('Dal');
  });
});

describe('stepTimerMinutes', () => {
  it('prefers structured minutes', () => {
    expect(stepTimerMinutes({ text: '25 मिनट पकाएँ', timerMinutes: [25] })).toEqual([25]);
    expect(stepTimerMinutes({ text: 'bake 25 minutes' })).toEqual(findTimerMinutes('bake 25 minutes'));
    expect(stepTimerMinutes({ text: 'bake 25 minutes' })).toEqual([25]);
  });
});

describe('allergensOf', () => {
  it('uses the carried hits', () => {
    const hit: AllergenHit = { id: 'dairy', label: 'Dairy', level: 'contains', ingredients: [0] };
    const r = { ...base, ingredients: ['दूध 1 कप'], allergens: [hit] };
    expect(allergensOf(r)).toEqual([hit]);
    const plain = { ...base, ingredients: ['1 cup milk'] };
    expect(allergensOf(plain)).toEqual(detectAllergens(plain.ingredients));
  });
});
