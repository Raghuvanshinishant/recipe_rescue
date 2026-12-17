import { describe, expect, it } from 'vitest';
import { formatQuantity, normaliseFractions, parseLeadingQuantity } from '../src/lib/quantity';

describe('normaliseFractions', () => {
  it.each([
    ['½ tsp', '1/2 tsp'],
    ['1½ cups', '1 1/2 cups'],
    ['1 ½ cups', '1 1/2 cups'],
    ['about ¼ cup', 'about 1/4 cup'],
    ['1⁄2 cup', '1/2 cup'],
  ])('%s → %s', (input, expected) => {
    expect(normaliseFractions(input)).toBe(expected);
  });
});

describe('parseLeadingQuantity', () => {
  it.each([
    ['2 cups flour', 2, undefined, ' cups flour'],
    ['1 1/2 tsp salt', 1.5, undefined, ' tsp salt'],
    ['½ onion', 0.5, undefined, ' onion'],
    ['400g paneer', 400, undefined, 'g paneer'],
    ['2-3 cloves garlic', 2, 3, ' cloves garlic'],
    ['2 to 3 green chillies', 2, 3, ' green chillies'],
    ['1-1/2 cups sugar', 1.5, undefined, ' cups sugar'],
    ['2 (14 oz) cans tomatoes', 2, undefined, ' (14 oz) cans tomatoes'],
    ['2 tomatoes', 2, undefined, ' tomatoes'],
    ['3 1-inch pieces ginger', 3, undefined, ' 1-inch pieces ginger'],
  ])('%s', (line, min, max, rest) => {
    const q = parseLeadingQuantity(line);
    expect(q?.min).toBeCloseTo(min);
    expect(q?.max).toBe(max);
    expect(q?.rest).toBe(rest);
  });

  it('returns null when there is no leading quantity', () => {
    expect(parseLeadingQuantity('Salt to taste')).toBeNull();
    expect(parseLeadingQuantity('Juice of 1 lemon')).toBeNull();
  });

  it('ignores a zero denominator', () => {
    expect(parseLeadingQuantity('1/0 cup')).toBeNull();
  });
});

describe('formatQuantity', () => {
  it.each([
    [2, '2'],
    [1.5, '1½'],
    [0.333, '⅓'],
    [0.25, '¼'],
    [2.6667, '2⅔'],
    [1.99, '2'],
    [0.42, '0.42'],
    [533.33, '533'],
    [0.05, '0.05'],
  ])('%d → %s', (n, expected) => {
    expect(formatQuantity(n)).toBe(expected);
  });
});
