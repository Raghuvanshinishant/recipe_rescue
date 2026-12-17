import { displayName, type SavedRecipe } from './boxModel';

// Embedding vectors are stored as base64 of their Float32 bytes: one short string
// per recipe instead of a ~3000-number array, because loadBox reads all of
// chrome.storage.local on every box change.

export function encodeVector(v: number[]): string {
  const bytes = new Uint8Array(new Float32Array(v).buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function decodeVector(s: string): Float32Array {
  const binary = atob(s);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

/** What gets embedded for a saved recipe: its name, tags and ingredients. */
export function embeddingText(r: SavedRecipe): string {
  return `${displayName(r.recipe)}. Tags: ${r.tags.join(', ')}. Ingredients: ${r.recipe.ingredients.join('; ')}`;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Ids of the saved recipes nearest in meaning to the query, best first. `exclude` are ones already shown. */
export function rankByMeaning(
  query: Float32Array,
  index: Map<string, Float32Array>,
  exclude: ReadonlySet<string>,
  opts: { top?: number; min?: number } = {},
): string[] {
  const { top = 8, min = 0.55 } = opts;
  return [...index]
    .filter(([id]) => !exclude.has(id))
    .map(([id, v]) => ({ id, score: cosine(query, v) }))
    .filter((r) => r.score >= min)
    .sort((a, b) => b.score - a.score)
    .slice(0, top)
    .map((r) => r.id);
}
