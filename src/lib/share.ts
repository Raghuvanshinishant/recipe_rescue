import { formatQuantity } from './quantity';
import { presentIngredients, presentSteps, servingsLabel, timesLine, type Presentation } from './present';
import type { Recipe } from './recipe';

// Sharing: the system share sheet where Chrome has one (macOS, Windows), and a
// WhatsApp link everywhere. WhatsApp formats *bold*, so the text is written for it;
// it still reads fine anywhere else.

export function recipeShareText(recipe: Recipe, p: Presentation): string {
  const lines = [`*${recipe.name}*`];
  const meta = [servingsLabel(recipe, p.factor), timesLine(recipe)].filter(Boolean).join(' · ');
  if (meta) lines.push(meta);
  lines.push('', '*Ingredients*', ...presentIngredients(recipe, p).map((l) => `• ${l}`));
  lines.push('', '*Method*', ...presentSteps(recipe, p).map((s, i) => `${i + 1}. ${s.text}`));
  if (recipe.sourceUrl) lines.push('', recipe.sourceUrl);
  return lines.join('\n');
}

export function whatsappUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function canShareNatively(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

/** 'cancelled' when the user closed the share sheet; that is not an error. */
export async function shareNatively(title: string, text: string): Promise<'shared' | 'cancelled' | 'failed'> {
  try {
    await navigator.share({ title, text });
    return 'shared';
  } catch (error) {
    return error instanceof DOMException && error.name === 'AbortError' ? 'cancelled' : 'failed';
  }
}

export { formatQuantity };
