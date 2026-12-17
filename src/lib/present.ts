import { allergenSentence, detectAllergens } from './allergens';
import { formatMinutes } from './duration';
import { formatQuantity } from './quantity';
import type { Recipe, RecipeStep } from './recipe';
import { convertTemperatures } from './temperature';
import { transformLine, type UnitSystem } from './units';

// The recipe as the user currently sees it — scaled and in their units. Shared
// by the side panel, cook mode, copy and print, so all four always agree.

export interface Presentation {
  factor: number;
  system: UnitSystem;
}

export function presentIngredients(recipe: Recipe, p: Presentation): string[] {
  return recipe.ingredients.map((line) => transformLine(line, p.factor, p.system));
}

export function presentSteps(recipe: Recipe, p: Presentation): RecipeStep[] {
  return recipe.steps.map((step) => ({ ...step, text: convertTemperatures(step.text, p.system) }));
}

/** "4 servings", "×1.5" when the page gives no servings, undefined when unscaled and unknown. */
export function servingsLabel(recipe: Recipe, factor: number): string | undefined {
  if (recipe.servings) {
    const n = recipe.servings * factor;
    return `${formatQuantity(n)} serving${n === 1 ? '' : 's'}`;
  }
  return factor === 1 ? undefined : `×${formatQuantity(factor)}`;
}

export function timesLine(recipe: Recipe): string | undefined {
  const parts = [
    recipe.prepMinutes && `Prep ${formatMinutes(recipe.prepMinutes)}`,
    recipe.cookMinutes && `Cook ${formatMinutes(recipe.cookMinutes)}`,
    recipe.totalMinutes && `Total ${formatMinutes(recipe.totalMinutes)}`,
  ].filter((t): t is string => Boolean(t));
  return parts.length ? parts.join(' · ') : undefined;
}

/**
 * "320 kcal per serving · 1,920 kcal in total" — the total only when the page
 * states servings, since per-serving figures times an unknown count mean nothing.
 */
export function caloriesLine(recipe: Recipe, factor: number): string | undefined {
  const kcal = recipe.nutrition?.calories;
  if (kcal === undefined) return undefined;
  const perServing = `${kcal.toLocaleString('en')} kcal per serving`;
  if (!recipe.servings) return perServing;
  const total = Math.round(kcal * recipe.servings * factor);
  return `${perServing} · ${total.toLocaleString('en')} kcal in total`;
}

/** Plain-text / Markdown version for the clipboard: pastes cleanly into notes or WhatsApp. */
export function recipeToMarkdown(recipe: Recipe, p: Presentation): string {
  const lines: string[] = [`# ${recipe.name}`, ''];
  const meta = [servingsLabel(recipe, p.factor), timesLine(recipe)].filter(Boolean);
  if (meta.length) lines.push(meta.join(' · '), '');
  const calories = caloriesLine(recipe, p.factor);
  if (calories) lines.push(calories, '');
  const allergens = allergenSentence(detectAllergens(recipe.ingredients));
  if (allergens) lines.push(`Allergens: ${allergens} (From ingredient names; check labels.)`, '');

  lines.push('## Ingredients', '');
  for (const line of presentIngredients(recipe, p)) lines.push(`- ${line}`);

  lines.push('', '## Method', '');
  let section: string | undefined;
  let n = 0;
  for (const step of presentSteps(recipe, p)) {
    if (step.section && step.section !== section) {
      section = step.section;
      lines.push('', `### ${section}`, '');
    }
    lines.push(`${++n}. ${step.text}`);
  }
  if (recipe.sourceUrl) lines.push('', `Source: ${recipe.sourceUrl}`);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}
