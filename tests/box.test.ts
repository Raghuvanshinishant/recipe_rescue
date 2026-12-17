import { describe, expect, it } from 'vitest';
import { allTags, filterBox, normaliseTag, recipeId, type SavedRecipe } from '../src/lib/boxModel';
import type { Recipe } from '../src/lib/recipe';
import { recipeShareText, whatsappUrl } from '../src/lib/share';
import {
  aisleOf,
  buildShoppingList,
  groupByAisle,
  ingredientName,
  shoppingListText,
} from '../src/lib/shopping';

describe('ingredientName', () => {
  it.each([
    [' large onions, thinly sliced', 'onion'],
    [' onion', 'onion'],
    [' ripe tomatoes (about 400 g)', 'tomato'],
    [' fresh coriander leaves, to garnish', 'fresh coriander leaf'],
    [' of basmati rice, rinsed', 'basmati rice'],
    [' green chillies, slit', 'green chilli'],
    [' cloves garlic', 'cloves garlic'],
    ['Salt to taste', 'salt'],
    [' strawberries', 'strawberry'],
    [' chickpeas', 'chickpea'],
    [' hummus', 'hummus'],
  ])('%s → %s', (text, expected) => {
    expect(ingredientName(text)).toBe(expected);
  });
});

describe('buildShoppingList', () => {
  const dal = { name: 'Dal', factor: 1, ingredients: ['1 cup toor dal', '2 large onions, sliced', 'Salt to taste', '2 cups water', '2-3 green chillies'] };
  const sabzi = { name: 'Sabzi', factor: 1, ingredients: ['1 onion', '1 tsp salt', '2 tbsp toor dal', '200 g toor dal'] };

  it('merges the same ingredient across recipes', () => {
    const items = buildShoppingList([dal, sabzi]);
    const byName = Object.fromEntries(items.map((i) => [i.name, i]));
    expect(byName['onion']?.text).toBe('3 onions');
    expect(byName['onion']?.recipes).toEqual(['Dal', 'Sabzi']);
    expect(byName['salt']?.text).toBe('1 tsp salt (+ to taste)');
    expect(byName['toor dal']?.text).toBe('1⅛ cups + 200 g toor dal');
    expect(byName['green chilli']?.text).toBe('3 green chillies');
  });

  it('leaves out water', () => {
    expect(buildShoppingList([dal]).map((i) => i.name)).not.toContain('water');
  });

  it('applies each recipe’s scale and rounds counts up', () => {
    const items = buildShoppingList([{ name: 'Dal', factor: 1.5, ingredients: ['1 onion', '1 cup rice'] }]);
    expect(items.map((i) => i.text)).toEqual(['2 onions', '1½ cups rice']);
  });

  it('marks ingredients with no amount as needed', () => {
    expect(buildShoppingList([{ name: 'X', factor: 1, ingredients: ['Oil for frying'] }])[0]?.text).toBe('oil (as needed)');
  });
});

describe('aisles', () => {
  it.each([
    ['onion', 'Vegetables & fruit'],
    ['green chilli', 'Vegetables & fruit'],
    ['chilli powder', 'Spices & masalas'],
    ['bell pepper', 'Vegetables & fruit'],
    ['black pepper', 'Spices & masalas'],
    ['coconut milk', 'Oils, sauces & condiments'],
    ['milk', 'Dairy & eggs'],
    ['paneer', 'Dairy & eggs'],
    ['egg', 'Dairy & eggs'],
    ['toor dal', 'Dal, beans & nuts'],
    ['basmati rice', 'Rice, flour & bread'],
    ['atta', 'Rice, flour & bread'],
    ['chicken thigh', 'Meat & fish'],
    ['ghee', 'Dairy & eggs'],
    ['jeera', 'Spices & masalas'],
    ['mustard oil', 'Oils, sauces & condiments'],
    ['sugar', 'Baking'],
    ['tofu', 'Other'],
  ] as const)('%s → %s', (name, aisle) => {
    expect(aisleOf(name)).toBe(aisle);
  });

  it('groups in shop order and shares only what is left to buy', () => {
    const items = buildShoppingList([{ name: 'X', factor: 1, ingredients: ['1 tsp salt', '2 onions', '1 cup rice'] }]);
    expect(groupByAisle(items).map((g) => g.aisle)).toEqual(['Vegetables & fruit', 'Rice, flour & bread', 'Spices & masalas']);
    expect(shoppingListText(items, new Set(['salt']))).toBe(
      ['*Shopping list*', '', '*Vegetables & fruit*', '• 2 onions', '', '*Rice, flour & bread*', '• 1 cup rice'].join('\n'),
    );
  });
});

describe('recipe box', () => {
  it('gives the same id to the same page however it was reached', () => {
    const a = recipeId('https://www.example.com/dal/?utm_source=ig&fbclid=1', 'Dal');
    const b = recipeId('https://example.com/dal', 'Dal');
    const c = recipeId('https://example.com/other', 'Dal');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(recipeId('https://example.com/r?id=7', 'X')).not.toBe(recipeId('https://example.com/r?id=8', 'X'));
  });

  const recipe = (name: string, ingredients: string[]): Recipe => ({ name, ingredients, steps: [] });
  const items: SavedRecipe[] = [
    { id: '1', recipe: recipe('Weeknight Dal', ['1 cup toor dal']), savedAt: 1, notes: 'Pressure cooker, 3 whistles', tags: ['dinner', 'quick'] },
    { id: '2', recipe: recipe('Paneer Tikka', ['200 g paneer']), savedAt: 2, notes: '', tags: ['party'] },
    { id: '3', recipe: recipe('Masala Chai', ['1 cup milk']), savedAt: 3, notes: 'less sugar', tags: ['quick'] },
  ];

  it('searches name, notes, tags and ingredients, newest first', () => {
    expect(filterBox(items, '', null).map((i) => i.id)).toEqual(['3', '2', '1']);
    expect(filterBox(items, 'dal pressure', null).map((i) => i.id)).toEqual(['1']);
    expect(filterBox(items, 'paneer', null).map((i) => i.id)).toEqual(['2']);
    expect(filterBox(items, 'SUGAR', null).map((i) => i.id)).toEqual(['3']);
    expect(filterBox(items, '', 'quick').map((i) => i.id)).toEqual(['3', '1']);
    expect(filterBox(items, 'chai', 'dinner')).toEqual([]);
  });

  it('collects and normalises tags', () => {
    expect(allTags(items)).toEqual(['dinner', 'party', 'quick']);
    expect(normaliseTag('  #Weeknight   Dinner ')).toBe('weeknight dinner');
  });
});

describe('share text', () => {
  it('formats a recipe for WhatsApp', () => {
    const r: Recipe = { name: 'Chai', servings: 2, ingredients: ['1 cup milk', '2 tsp sugar'], steps: [{ text: 'Boil.' }], sourceUrl: 'https://example.com/chai' };
    expect(recipeShareText(r, { factor: 2, system: 'original' })).toBe(
      ['*Chai*', '4 servings', '', '*Ingredients*', '• 2 cups milk', '• 4 tsp sugar', '', '*Method*', '1. Boil.', '', 'https://example.com/chai'].join('\n'),
    );
    expect(whatsappUrl('a b&c')).toBe('https://wa.me/?text=a%20b%26c');
  });
});
