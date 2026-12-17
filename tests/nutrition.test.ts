import { describe, expect, it } from 'vitest';
import { findRecipeNode } from '../src/lib/jsonld';
import { nutritionFacts, parseEnergy, parseMass, parseNutrition } from '../src/lib/nutrition';
import { caloriesLine } from '../src/lib/present';
import { normaliseRecipe } from '../src/lib/recipe';
import { legacyString, yoastGraph } from './fixtures/pages';

describe('parseEnergy', () => {
  it.each<[unknown, number | undefined]>([
    ['320 kcal', 320],
    ['320 calories', 320],
    ['320', 320],
    [320, 320],
    ['1,340 kJ', 320],
    ['About 250 kcal', 250],
    ['n/a', undefined],
    ['0 kcal', undefined],
    [undefined, undefined],
  ])('%s → %s', (value, expected) => {
    expect(parseEnergy(value)).toBe(expected);
  });
});

describe('parseMass', () => {
  it('reads grams and milligrams into the target unit', () => {
    expect(parseMass('12 g', 'g')).toBe(12);
    expect(parseMass('12.5g', 'g')).toBe(12.5);
    expect(parseMass('12 grams', 'g')).toBe(12);
    expect(parseMass('450 mg', 'mg')).toBe(450);
    expect(parseMass('0.45 g', 'mg')).toBe(450);
    expect(parseMass('450 mg', 'g')).toBe(0.5);
    expect(parseMass('7', 'g')).toBe(7);
    expect(parseMass('none', 'g')).toBeUndefined();
  });
});

describe('parseNutrition', () => {
  it('reads a NutritionInformation block', () => {
    const recipe = normaliseRecipe(findRecipeNode([yoastGraph])!);
    expect(recipe.nutrition).toEqual({
      calories: 320,
      servingSize: '1 bowl',
      protein: 14,
      carbs: 42,
      fat: 9,
      sodium: 450,
    });
  });

  it('is undefined when the page has none, or only a serving size', () => {
    expect(normaliseRecipe(findRecipeNode([legacyString])!).nutrition).toBeUndefined();
    expect(parseNutrition({ '@type': 'NutritionInformation', servingSize: '1 slice' })).toBeUndefined();
    expect(parseNutrition('320 kcal')).toBeUndefined();
  });

  it('lists the published values in a fixed order', () => {
    expect(nutritionFacts({ fat: 9, protein: 14, sodium: 450 })).toEqual([
      { label: 'Protein', value: '14 g' },
      { label: 'Fat', value: '9 g' },
      { label: 'Sodium', value: '450 mg' },
    ]);
  });
});

describe('caloriesLine', () => {
  const dal = normaliseRecipe(findRecipeNode([yoastGraph])!);

  it('keeps per serving fixed and scales the total with the servings', () => {
    expect(caloriesLine(dal, 1)).toBe('320 kcal per serving · 1,280 kcal in total');
    expect(caloriesLine(dal, 1.5)).toBe('320 kcal per serving · 1,920 kcal in total');
  });

  it('gives no total when servings are unknown', () => {
    expect(caloriesLine({ ...dal, servings: undefined }, 2)).toBe('320 kcal per serving');
  });

  it('is undefined without calories', () => {
    expect(caloriesLine({ ...dal, nutrition: undefined }, 1)).toBeUndefined();
  });
});
