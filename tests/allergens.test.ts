import { describe, expect, it } from 'vitest';
import { allergenSentence, allergensInLine, detectAllergens, mergeHiddenAllergens, GEMINI_ALLERGEN_NOTE, type AllergenId } from '../src/lib/allergens';

const ids = (line: string) => allergensInLine(line).map((a) => (a.level === 'possible' ? `${a.id}?` : a.id));

describe('allergensInLine — finds', () => {
  it.each<[string, string[]]>([
    ['2 cups all-purpose flour', ['gluten']],
    ['1 cup maida', ['gluten']],
    ['1 cup wholewheat atta', ['gluten']],
    ['2 tbsp soy sauce', ['gluten', 'soy']],
    ['200g egg noodles', ['gluten', 'egg']],
    ['2 tbsp ghee', ['dairy']],
    ['200g paneer, cubed', ['dairy']],
    ['1 cup buttermilk', ['dairy']],
    ['½ cup crème fraîche', ['dairy']],
    ['3 eggs', ['egg']],
    ['2 tbsp mayonnaise', ['egg']],
    ['¼ cup roasted peanuts', ['peanut']],
    ['1 tbsp groundnut oil', ['peanut']],
    ['10 kaju (cashews)', ['treenut']],
    ['¼ cup pine nuts', ['treenut']],
    ['1 tbsp til (sesame seeds)', ['sesame']],
    ['2 tbsp tahini', ['sesame']],
    ['1 tbsp fish sauce', ['fish']],
    ['1 tsp Worcestershire sauce', ['fish']],
    ['500g prawns', ['shellfish']],
    ['2 tbsp oyster sauce', ['shellfish']],
    ['1 tsp rai (mustard seeds)', ['mustard']],
    ['2 stalks celery', ['celery']],
    ['200g firm tofu', ['soy']],
  ])('%s', (line, expected) => {
    expect(ids(line)).toEqual(expected);
  });
});

describe('allergensInLine — does not cry wolf', () => {
  it.each<[string, string[]]>([
    ['1 eggplant, cubed', []],
    ['½ tsp nutmeg', []],
    ['400 ml coconut milk', []],
    ['2 tbsp peanut butter', ['peanut']],
    ['1 cup almond milk', ['treenut']],
    ['1 cup soy milk', ['soy']],
    ['200g oyster mushrooms', []],
    ['1 can water chestnuts', []],
    ['1 small butternut squash', []],
    ['1 can butter beans', []],
    ['1 tsp cream of tartar', []],
    ['200g rice noodles', []],
    ['1 cup besan (gram flour)', []],
    ['2 tbsp cornflour', []],
    ['2 tbsp vegan butter', []],
    ['1 cup dairy-free yogurt', []],
    ['2 cups gluten-free all-purpose flour', []],
    ['1 tbsp flax egg', []],
    ['1 tbsp cocoa butter', []],
    ['A handful of curry leaves', []],
    ['1 cup kale', []],
    ['¼ cup raisins', []],
    ['Salt to taste', []],
  ])('%s', (line, expected) => {
    expect(ids(line)).toEqual(expected);
  });

  it('keeps the allergen when "free" comes after it', () => {
    expect(ids('2 cups flour (gluten-free if you like)')).toEqual(['gluten']);
  });
});

describe('allergensInLine — possible', () => {
  it.each<[string, string[]]>([
    ['1 cup rolled oats', ['gluten?']],
    ['A pinch of hing (asafoetida)', ['gluten?']],
    ['1 stock cube', ['gluten?']],
    ['1 cup oat milk', ['gluten?']],
  ])('%s', (line, expected) => {
    expect(ids(line)).toEqual(expected);
  });
});

describe('detectAllergens', () => {
  const ingredients = ['2 cups flour', '1 cup oats', '100g butter', '2 eggs', 'Pinch of hing', '½ cup walnuts'];

  it('aggregates by allergen, contains before possible, with the lines that matched', () => {
    const hits = detectAllergens(ingredients);
    expect(hits.map((h) => [h.id, h.level, h.ingredients])).toEqual([
      ['gluten', 'contains', [0, 1, 4]],
      ['dairy', 'contains', [2]],
      ['egg', 'contains', [3]],
      ['treenut', 'contains', [5]],
    ]);
  });

  it('marks an allergen possible only when no line contains it outright', () => {
    const hits = detectAllergens(['1 cup oats', '1 tsp hing']);
    expect(hits).toEqual([{ id: 'gluten' as AllergenId, label: 'Gluten', level: 'possible', ingredients: [0, 1] }]);
  });

  it('writes a sentence for copy and print', () => {
    expect(allergenSentence(detectAllergens(['1 cup oats', '2 tbsp ghee', '1 tsp rai']))).toBe(
      'Contains: Dairy, Mustard. May contain: Gluten.',
    );
    expect(allergenSentence(detectAllergens(['Salt to taste']))).toBeUndefined();
  });
});

describe('mergeHiddenAllergens', () => {
  const lines = ['1 cup milk', '1 cup store-bought pesto', 'salt'];

  it('adds a new allergen as possible, from gemini, with the reason', () => {
    const merged = mergeHiddenAllergens(detectAllergens(lines), [{ index: 1, allergen: 'treenut', reason: 'Pesto often has pine nuts or cashews.' }], lines.length);
    const hit = merged.find((h) => h.id === 'treenut');
    expect(hit).toMatchObject({ label: 'Tree nuts', level: 'possible', source: 'gemini', ingredients: [1] });
    expect(hit?.reasons).toEqual({ 1: 'Pesto often has pine nuts or cashews.' });
  });

  it('adds a line to an existing hit without duplicating it', () => {
    const base = detectAllergens(lines);
    const merged = mergeHiddenAllergens(base, [{ index: 1, allergen: 'dairy', reason: 'Pesto has parmesan.' }, { index: 0, allergen: 'dairy', reason: 'again' }], lines.length);
    expect(merged.filter((h) => h.id === 'dairy').length).toBe(1);
    const dairy = merged.find((h) => h.id === 'dairy');
    expect(dairy?.ingredients).toEqual([0, 1]);
    expect(dairy?.level).toBe('contains');
    expect(dairy?.source).toBeUndefined();
    expect(dairy?.reasons?.[1]).toBe('Pesto has parmesan.');
    expect(base.find((h) => h.id === 'dairy')?.ingredients).toEqual([0]); // input untouched
  });

  it('drops out-of-range and malformed finds, and keeps the usual order', () => {
    const merged = mergeHiddenAllergens(
      detectAllergens(lines),
      [
        { index: 9, allergen: 'soy', reason: 'x' },
        { index: -1, allergen: 'soy', reason: 'x' },
        { index: 1, allergen: 'nope' as AllergenId, reason: 'x' },
        { index: 1, allergen: 'gluten', reason: 'Some pesto has bread.' },
      ],
      lines.length,
    );
    expect(merged.map((h) => h.id)).toEqual(['dairy', 'gluten']);
  });

  it('has a note for the ✨ chips', () => {
    expect(GEMINI_ALLERGEN_NOTE).toContain('✨');
  });
});
