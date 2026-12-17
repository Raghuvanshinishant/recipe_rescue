import { GeminiError } from './gemini';
import { allergensOf } from './allergens';
import { idOf } from './boxModel';
import { versionLabel, type GeminiRecipe, type VersionRequest } from './prompts';
import type { Recipe, Variant } from './recipe';

// Zero digits of the Indic and Arabic-Indic blocks; each block is ten digits long.
const DIGIT_ZEROS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66];

/** Western digits in place of Devanagari and other Indic digits, so quantities scale. */
export function normaliseDigits(s: string): string {
  return s.replace(/[٠-٩۰-۹०-९০-৯੦-੯૦-૯୦-୯௦-௯౦-౯೦-೯൦-൯]/g, (ch) => {
    const code = ch.codePointAt(0)!;
    const zero = DIGIT_ZEROS.find((z) => code >= z && code < z + 10)!;
    return String(code - zero);
  });
}

const line = (s: unknown): string => (typeof s === 'string' ? normaliseDigits(s.replace(/\s+/g, ' ').trim()) : '');

export function recipeFromGemini(
  g: GeminiRecipe,
  opts: { origin?: Recipe['origin']; sourceUrl?: string; image?: string; base?: Recipe; variant?: Variant },
): Recipe {
  const { base } = opts;
  const ingredients = (g.ingredients ?? []).map((i) => ({ ...i, text: line(i.text) })).filter((i) => i.text);
  const steps = (g.steps ?? []).map((s) => ({ ...s, text: line(s.text) })).filter((s) => s.text);
  if (ingredients.length === 0 || steps.length === 0) throw new GeminiError('bad-answer', 'no ingredients or no steps');

  const changed = ingredients.flatMap((i, index) => (i.changed ? [{ index, was: i.was ? line(i.was) : undefined }] : []));
  const prep = (g.prep ?? []).map(line).filter(Boolean);

  const recipe: Recipe = {
    name: line(g.name) || base?.name || 'Untitled recipe',
    image: opts.image ?? base?.image,
    servings: g.servings && g.servings > 0 ? g.servings : base?.servings,
    yieldText: g.yieldText ? line(g.yieldText) : base?.yieldText,
    ingredients: ingredients.map((i) => i.text),
    steps: steps.map((s) => {
      const step: Recipe['steps'][number] = { text: s.text };
      if (s.section) step.section = line(s.section);
      if (s.timerMinutes?.length) step.timerMinutes = s.timerMinutes.filter((m) => m > 0);
      if (s.changed) step.changed = true;
      return step;
    }),
    prepMinutes: g.prepMinutes ?? base?.prepMinutes,
    cookMinutes: g.cookMinutes ?? base?.cookMinutes,
    totalMinutes: g.totalMinutes ?? base?.totalMinutes,
    sourceUrl: opts.sourceUrl ?? base?.sourceUrl,
    origin: opts.origin ?? base?.origin ?? 'page-text',
  };
  if (opts.variant) recipe.variant = opts.variant;
  if (changed.length) recipe.changed = changed;
  if (prep.length) recipe.prep = prep;
  return recipe;
}

/** The base recipe as Gemini changed it, with the variant, changed marks and carry-over rules applied. */
export function buildVersion(base: Recipe, req: VersionRequest, g: GeminiRecipe): Recipe {
  const variant: Variant = { kind: req.kind, label: versionLabel(base, req), request: JSON.stringify(req), baseName: base.name, baseId: idOf(base) };
  const v = recipeFromGemini(g, { base, variant });
  // Ingredient -/+ marks are for real substitutions only. Translate rewrites every line,
  // and equipment and rewrite leave the ingredients alone.
  if (req.kind !== 'diet' && req.kind !== 'swap') delete v.changed;
  // A translation rewrites every step, so a step mark would show all of them as changed.
  if (req.kind === 'translate') for (const step of v.steps) delete step.changed;
  // Rewrite touches the method only: whatever the answer did to the ingredients is ignored.
  if (req.kind === 'rewrite') v.ingredients = [...base.ingredients];
  // Diet and swap change what is in the food, so the page's nutrition no longer applies.
  if (base.nutrition && req.kind !== 'diet' && req.kind !== 'swap') v.nutrition = base.nutrition;
  if (req.kind === 'translate') {
    // Allergen detection only reads English: carry the base's hits across, line for line.
    if (v.ingredients.length === base.ingredients.length) v.allergens = allergensOf(base);
    else {
      v.allergens = [];
      v.allergensUnchecked = true;
    }
  }
  return v;
}
