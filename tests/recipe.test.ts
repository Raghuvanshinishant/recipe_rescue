import { describe, expect, it } from 'vitest';
import { findRecipeNode } from '../src/lib/jsonld';
import { normaliseRecipe } from '../src/lib/recipe';
import { legacyString, mainEntity, noRecipe, rawNewline, sectionedArray, yoastGraph } from './fixtures/pages';

function read(...blocks: string[]) {
  const node = findRecipeNode(blocks);
  if (!node) throw new Error('no recipe found');
  return normaliseRecipe(node, 'https://example.com/r');
}

describe('findRecipeNode', () => {
  it('finds a Recipe inside @graph', () => {
    expect(findRecipeNode([yoastGraph])?.['name']).toBe('Weeknight Dal &amp; Rice');
  });

  it('finds a Recipe in a top-level array with an array @type', () => {
    expect(findRecipeNode([sectionedArray])?.['name']).toBe('Layer Cake');
  });

  it('accepts a full schema.org URL as @type', () => {
    expect(findRecipeNode([legacyString])?.['name']).toBe('Lemonade');
  });

  it('finds a Recipe under mainEntity', () => {
    expect(findRecipeNode([mainEntity])?.['name']).toBe('Chai');
  });

  it('recovers from raw newlines inside JSON strings', () => {
    expect(findRecipeNode([rawNewline])?.['name']).toBe('Toast');
  });

  it('skips unparseable and non-recipe blocks', () => {
    expect(findRecipeNode(['{not json', noRecipe, mainEntity])?.['name']).toBe('Chai');
    expect(findRecipeNode([noRecipe])).toBeNull();
    expect(findRecipeNode([])).toBeNull();
  });
});

describe('normaliseRecipe', () => {
  it('reads a Yoast recipe', () => {
    const r = read(yoastGraph);
    expect(r.name).toBe('Weeknight Dal & Rice');
    expect(r.image).toBe('https://example.com/dal.jpg');
    expect(r.servings).toBe(4);
    expect(r.ingredients).toHaveLength(5);
    expect(r.steps.map((s) => s.text)).toEqual([
      'Rinse the dal until the water runs clear.',
      'Pressure cook with water and turmeric for 3 whistles, about 15 minutes.',
      'Heat ghee, add the tempering and pour over the dal.',
    ]);
    expect([r.prepMinutes, r.cookMinutes, r.totalMinutes]).toEqual([10, 35, 45]);
  });

  it('keeps section headings on each step', () => {
    const r = read(sectionedArray);
    expect(r.steps).toEqual([
      { section: 'Cake', text: 'Cream the butter and sugar.' },
      { section: 'Cake', text: 'Bake for 25-30 minutes.' },
      { section: 'Frosting', text: 'Whip until stiff, about 4 min.' },
    ]);
    expect(r.servings).toBe(8);
    expect(r.yieldText).toBe('Serves 8-10');
  });

  it('splits a numbered instruction string and reads the old ingredients key', () => {
    const r = read(legacyString);
    expect(r.servings).toBe(6);
    expect(r.ingredients).toEqual(['1 cup lemon juice', '1 cup sugar', '6 cups water']);
    expect(r.steps.map((s) => s.text)).toEqual([
      'Dissolve the sugar in 1 cup of hot water.',
      'Add the juice and the rest of the water.',
      'Chill for 1 hour.',
    ]);
  });

  it('leaves servings undefined when the page does not state them', () => {
    expect(read(mainEntity).servings).toBeUndefined();
  });
});
