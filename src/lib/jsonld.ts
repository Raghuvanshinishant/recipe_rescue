// Find the schema.org Recipe object among a page's JSON-LD blocks.
//
// Sites nest it in several ways: a bare object, a top-level array, an `@graph`
// (Yoast and most WordPress SEO plugins), or under `mainEntity`. `@type` may be a
// string or an array (["Recipe", "NewsArticle"]).

export type JsonObject = Record<string, unknown>;

const NESTING_KEYS = ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item'];
const MAX_DEPTH = 8;

export function findRecipeNode(rawBlocks: readonly string[]): JsonObject | null {
  for (const raw of rawBlocks) {
    const data = parseLenient(raw);
    if (data === undefined) continue;
    const found = search(data, 0);
    if (found) return found;
  }
  return null;
}

/**
 * JSON.parse, retried once with control characters replaced by spaces: some sites
 * emit raw newlines inside JSON strings, which is invalid JSON but common.
 */
export function parseLenient(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    try {
      return JSON.parse(raw.replace(/[\u0000-\u001f]+/g, ' '));
    } catch {
      return undefined;
    }
  }
}

function isRecipeType(type: unknown): boolean {
  if (typeof type === 'string') return type === 'Recipe' || type.endsWith('/Recipe');
  if (Array.isArray(type)) return type.some(isRecipeType);
  return false;
}

function search(node: unknown, depth: number): JsonObject | null {
  if (depth > MAX_DEPTH || node === null || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = search(child, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const obj = node as JsonObject;
  if (isRecipeType(obj['@type'])) return obj;
  for (const key of NESTING_KEYS) {
    if (key in obj) {
      const found = search(obj[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}
