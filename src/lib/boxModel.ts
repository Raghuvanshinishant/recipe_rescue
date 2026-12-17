import type { Recipe } from './recipe';

// The recipe box's data and the pure operations on it. Storage lives in
// boxStore.ts; this file runs in Node tests as well.

export interface SavedRecipe {
  id: string;
  recipe: Recipe;
  savedAt: number;
  notes: string;
  tags: string[];
}

export interface ShoppingState {
  /** Saved recipe id → scale it was added at. */
  recipes: Record<string, number>;
  /** Item keys ticked off. */
  ticked: string[];
}

export const EMPTY_SHOPPING: ShoppingState = { recipes: {}, ticked: [] };

// Tracking parameters that make one page look like many.
const TRACKING = /^(?:utm_|fbclid$|gclid$|mc_|ref$|ref_|igshid$|share$|amp$)/i;

/** The same recipe page, however it was reached, gets the same id. */
export function recipeId(sourceUrl: string | undefined, name: string): string {
  let key = name.trim().toLowerCase();
  if (sourceUrl) {
    try {
      const url = new URL(sourceUrl);
      const params = [...url.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort();
      const query = params.length ? `?${new URLSearchParams(params).toString()}` : '';
      key = `${url.hostname.replace(/^www\./, '').toLowerCase()}${url.pathname.replace(/\/+$/, '')}${query}`;
    } catch {
      // not a URL: fall back to the name
    }
  }
  return `r${fnv1a(key)}${fnv1a(`${key}#`)}`;
}

/** The id a recipe is saved under. A version gets its own, distinct from its base. */
export function idOf(recipe: Recipe): string {
  const v = recipe.variant;
  // Base id plus the request, not the name Gemini returned: two swaps of one line with
  // different substitutes, or a stacked version, must not collide. Not a URL fragment:
  // recipeId ignores those.
  if (v) return recipeId(undefined, `${v.baseId}#${v.request}`);
  // A photo recipe has no URL, and Gemini often names it nothing or the same as another: the
  // ingredient lines keep two of them apart. Recipes with a URL keep the ids they were saved under.
  if (!recipe.sourceUrl) return recipeId(undefined, `${recipe.name}\n${recipe.ingredients.join('\n')}`);
  return recipeId(recipe.sourceUrl, recipe.name);
}

/** Short fingerprint of a recipe's ingredient lines, for cache keys that must not outlive an edit. */
export function linesHash(lines: readonly string[]): string {
  return fnv1a(lines.join('\n'));
}

export function displayName(recipe: Recipe): string {
  return recipe.variant ? `${recipe.name} · ${recipe.variant.label}` : recipe.name;
}

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function normaliseTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, ' ').slice(0, 30);
}

export function allTags(items: readonly SavedRecipe[]): string[] {
  return [...new Set(items.flatMap((i) => i.tags))].sort();
}

/**
 * Every word of the query must appear somewhere: name, notes, tags, site or
 * ingredients. "dal pressure" finds the dal whose notes mention the pressure cooker.
 */
export function filterBox(items: readonly SavedRecipe[], query: string, tag: string | null): SavedRecipe[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items
    .filter((item) => !tag || item.tags.includes(tag))
    .filter((item) => {
      if (!words.length) return true;
      const haystack = [
        item.recipe.name,
        item.notes,
        item.tags.join(' '),
        item.recipe.sourceUrl ?? '',
        item.recipe.ingredients.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return words.every((w) => haystack.includes(w));
    })
    .sort((a, b) => b.savedAt - a.savedAt);
}
