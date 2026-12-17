import { describe, expect, it } from 'vitest';
import { cosine, embeddingText, rankByMeaning } from '../src/lib/semantic';
import type { SavedRecipe } from '../src/lib/boxModel';

const f = (...n: number[]) => new Float32Array(n);

describe('cosine', () => {
  it('is 1 for equal vectors, 0 for orthogonal, and 0 when a vector is all zeros', () => {
    expect(cosine(f(1, 2, 3), f(1, 2, 3))).toBeCloseTo(1);
    expect(cosine(f(1, 0), f(0, 1))).toBeCloseTo(0);
    expect(cosine(f(0, 0), f(1, 1))).toBe(0);
  });
});

describe('rankByMeaning', () => {
  const index = new Map([
    ['near', f(1, 0.1)],
    ['mid', f(1, 1)],
    ['far', f(0, 1)],
    ['shown', f(1, 0)],
  ]);
  it('returns ids by similarity, skipping excluded ids and those under min', () => {
    expect(rankByMeaning(f(1, 0), index, new Set(['shown']), { min: 0.5 })).toEqual(['near', 'mid']);
  });
  it('applies top', () => {
    expect(rankByMeaning(f(1, 0), index, new Set(), { top: 2, min: 0 })).toEqual(['shown', 'near']);
  });
  it('defaults to top 8 and min 0.55', () => {
    expect(rankByMeaning(f(1, 0), index, new Set())).toEqual(['shown', 'near', 'mid']);
  });
});

describe('embeddingText', () => {
  it('joins the display name, tags and ingredients', () => {
    const saved = {
      id: 'r1',
      savedAt: 1,
      notes: '',
      tags: ['indian', 'dal'],
      recipe: { name: 'Dal', ingredients: ['1 cup dal', 'salt'], steps: [], variant: { label: 'Vegan', baseName: 'Dal', baseId: 'b', request: 'q' } },
    } as unknown as SavedRecipe;
    expect(embeddingText(saved)).toBe('Dal · Vegan. Tags: indian, dal. Ingredients: 1 cup dal; salt');
  });
});
