import { describe, expect, it } from 'vitest';
import { findRecipeNode } from '../src/lib/jsonld';
import { recipeToMarkdown, servingsLabel } from '../src/lib/present';
import { normaliseRecipe } from '../src/lib/recipe';
import { factorFromAmount, scalableIngredient } from '../src/lib/scale';
import { convertTemperatures, toCelsius, toFahrenheit } from '../src/lib/temperature';
import { findTimerMinutes } from '../src/lib/timers';
import { sectionedArray, yoastGraph } from './fixtures/pages';

describe('convertTemperatures', () => {
  it.each([
    ['Preheat the oven to 350°F.', 'metric', 'Preheat the oven to 180°C.'],
    ['Bake at 425 degrees F for 20 minutes.', 'metric', 'Bake at 220°C for 20 minutes.'],
    ['Heat to 375F.', 'metric', 'Heat to 190°C.'],
    ['Preheat to 180°C.', 'us', 'Preheat to 350°F.'],
    ['Roast at 200 C until golden.', 'us', 'Roast at 400°F until golden.'],
    ['Preheat to 180°C.', 'metric', 'Preheat to 180°C.'],
    ['Preheat to 350°F.', 'original', 'Preheat to 350°F.'],
  ] as const)('%s (%s)', (text, system, expected) => {
    expect(convertTemperatures(text, system)).toBe(expected);
  });

  it('leaves steps that already give both scales', () => {
    const text = 'Preheat to 180°C (350°F).';
    expect(convertTemperatures(text, 'metric')).toBe(text);
    expect(convertTemperatures(text, 'us')).toBe(text);
  });

  it('never reads cups or counts as temperatures', () => {
    expect(convertTemperatures('Add 2 C of stock.', 'metric')).toBe('Add 2 C of stock.');
    expect(convertTemperatures('Use 100 Cal of sugar.', 'us')).toBe('Use 100 Cal of sugar.');
  });

  it('rounds to oven dial steps', () => {
    expect(toCelsius(350)).toBe(180);
    expect(toCelsius(400)).toBe(200);
    expect(toCelsius(110)).toBe(45);
    expect(toFahrenheit(180)).toBe(350);
    expect(toFahrenheit(220)).toBe(425);
    expect(toFahrenheit(40)).toBe(105);
  });
});

describe('findTimerMinutes with combined durations', () => {
  it.each([
    ['Simmer for 1 hour 30 minutes.', [90]],
    ['Bake 1 hr and 15 mins, then rest 10 minutes.', [75, 10]],
    ['Slow cook 2h 30m.', [150]],
    ['Rest 1 hour, then bake 45 minutes.', [60, 45]],
  ])('%s', (step, expected) => {
    expect(findTimerMinutes(step)).toEqual(expected);
  });
});

describe('scale from one ingredient', () => {
  it('reads the amount and unit the recipe uses', () => {
    expect(scalableIngredient('400g paneer, cubed')).toEqual({ amount: 400, unitLabel: 'g' });
    expect(scalableIngredient('1½ cups rice')).toEqual({ amount: 1.5, unitLabel: 'cups' });
    expect(scalableIngredient('2 large onions, sliced')).toEqual({ amount: 2, unitLabel: 'large onions' });
    expect(scalableIngredient('Salt to taste')).toBeNull();
  });

  it('turns what you have into a factor', () => {
    expect(factorFromAmount('400g paneer', '300')).toBeCloseTo(0.75);
    expect(factorFromAmount('2 cups flour', '3')).toBeCloseTo(1.5);
    expect(factorFromAmount('2 cups flour', '1 1/2')).toBeCloseTo(0.75);
    expect(factorFromAmount('2 cups flour', '½')).toBeCloseTo(0.25);
  });

  it('rejects input it cannot use', () => {
    expect(factorFromAmount('2 cups flour', 'some')).toBeNull();
    expect(factorFromAmount('2 cups flour', '0')).toBeNull();
    expect(factorFromAmount('2 cups flour', '1000')).toBeNull();
    expect(factorFromAmount('Salt to taste', '2')).toBeNull();
  });
});

describe('presentation', () => {
  const dal = normaliseRecipe(findRecipeNode([yoastGraph])!, 'https://example.com/dal');
  const cake = normaliseRecipe(findRecipeNode([sectionedArray])!, 'https://example.com/cake');

  it('labels servings, or the factor when servings are unknown', () => {
    expect(servingsLabel(dal, 1.5)).toBe('6 servings');
    expect(servingsLabel({ ...dal, servings: undefined }, 1.5)).toBe('×1½');
    expect(servingsLabel({ ...dal, servings: undefined }, 1)).toBeUndefined();
  });

  it('copies as Markdown, scaled, with sections and source', () => {
    expect(recipeToMarkdown(cake, { factor: 2, system: 'original' })).toBe(
      [
        '# Layer Cake',
        '',
        '16 servings',
        '',
        'Allergens: Contains: Gluten, Dairy. (From ingredient names; check labels.)',
        '',
        '## Ingredients',
        '',
        '- 4½ cups flour',
        '- 3 cups sugar',
        '- 16 oz butter',
        '',
        '## Method',
        '',
        '### Cake',
        '',
        '1. Cream the butter and sugar.',
        '2. Bake for 25-30 minutes.',
        '',
        '### Frosting',
        '',
        '3. Whip until stiff, about 4 min.',
        '',
        'Source: https://example.com/cake',
        '',
      ].join('\n'),
    );
  });
});
