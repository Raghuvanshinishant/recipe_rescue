import type { Recipe } from './recipe';
import { removeEmbedding } from './geminiStore';
import { EMPTY_SHOPPING, idOf, type SavedRecipe, type ShoppingState } from './boxModel';

// The recipe box and shopping list in chrome.storage.local: on this computer only,
// kept until the extension is removed. One key per recipe, so editing one
// recipe's notes never rewrites (or races with) another.

const RECIPE_PREFIX = 'recipe:';
const SHOPPING_KEY = 'shopping';

export async function loadBox(): Promise<SavedRecipe[]> {
  const all = await chrome.storage.local.get(null);
  return Object.entries(all)
    .filter(([key]) => key.startsWith(RECIPE_PREFIX))
    .map(([, value]) => value as SavedRecipe);
}

export async function loadSaved(id: string): Promise<SavedRecipe | undefined> {
  const key = RECIPE_PREFIX + id;
  return (await chrome.storage.local.get(key))[key] as SavedRecipe | undefined;
}

export async function saveRecipe(recipe: Recipe): Promise<SavedRecipe> {
  const id = idOf(recipe);
  const key = RECIPE_PREFIX + id;
  const existing = (await chrome.storage.local.get(key))[key] as SavedRecipe | undefined;
  if (existing) return existing;
  const saved: SavedRecipe = { id, recipe, savedAt: Date.now(), notes: '', tags: [] };
  await chrome.storage.local.set({ [key]: saved });
  return saved;
}

export async function updateSaved(id: string, patch: Partial<Pick<SavedRecipe, 'notes' | 'tags'>>): Promise<void> {
  const key = RECIPE_PREFIX + id;
  const existing = (await chrome.storage.local.get(key))[key] as SavedRecipe | undefined;
  if (!existing) return;
  await chrome.storage.local.set({ [key]: { ...existing, ...patch } });
}

export async function removeSaved(id: string): Promise<void> {
  await chrome.storage.local.remove(RECIPE_PREFIX + id);
  await removeEmbedding(id);
  const shopping = await loadShopping();
  if (id in shopping.recipes) {
    const { [id]: _removed, ...rest } = shopping.recipes;
    await saveShopping({ ...shopping, recipes: rest });
  }
}

export async function loadShopping(): Promise<ShoppingState> {
  const value = (await chrome.storage.local.get(SHOPPING_KEY))[SHOPPING_KEY] as ShoppingState | undefined;
  return value ?? EMPTY_SHOPPING;
}

export async function saveShopping(state: ShoppingState): Promise<void> {
  await chrome.storage.local.set({ [SHOPPING_KEY]: state });
}

/** Fires for changes made anywhere: this panel, another window's panel, or the print page. */
export function onBoxChanged(listener: () => void): void {
  chrome.storage.local.onChanged.addListener((changes) => {
    if (Object.keys(changes).some((k) => k.startsWith(RECIPE_PREFIX) || k === SHOPPING_KEY)) listener();
  });
}
