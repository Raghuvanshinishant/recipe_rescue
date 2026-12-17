import { parseDurationMinutes } from './duration';
import type { JsonObject } from './jsonld';
import { parseNutrition, type Nutrition } from './nutrition';
import { cleanText } from './text';

export interface RecipeStep {
  /** Heading of the HowToSection the step belongs to, if the recipe has sections. */
  section?: string;
  text: string;
}

export interface Recipe {
  name: string;
  image?: string;
  /** Servings the quantities are written for. Undefined when the page does not say. */
  servings?: number;
  /** The yield as the page wrote it, e.g. "Serves 4-6". */
  yieldText?: string;
  ingredients: string[];
  steps: RecipeStep[];
  prepMinutes?: number;
  cookMinutes?: number;
  totalMinutes?: number;
  /** Per serving, as the page publishes it. Undefined when the page has none. */
  nutrition?: Nutrition;
  sourceUrl?: string;
}

export function normaliseRecipe(node: JsonObject, sourceUrl?: string): Recipe {
  const { servings, yieldText } = parseYield(node['recipeYield'] ?? node['yield']);
  const prepMinutes = parseDurationMinutes(node['prepTime']);
  const cookMinutes = parseDurationMinutes(node['cookTime']);
  const totalMinutes =
    parseDurationMinutes(node['totalTime']) ??
    (prepMinutes !== undefined && cookMinutes !== undefined ? prepMinutes + cookMinutes : undefined);

  return {
    name: cleanText(node['name']) || 'Untitled recipe',
    image: pickImage(node['image']),
    servings,
    yieldText,
    // `ingredients` is the pre-2015 schema.org name, still emitted by some sites.
    ingredients: toArray(node['recipeIngredient'] ?? node['ingredients'])
      .map(cleanText)
      .filter((line) => line.length > 0),
    steps: flattenInstructions(node['recipeInstructions']),
    prepMinutes,
    cookMinutes,
    totalMinutes,
    nutrition: parseNutrition(node['nutrition']),
    sourceUrl,
  };
}

function toArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function pickImage(value: unknown): string | undefined {
  for (const candidate of toArray(value)) {
    if (typeof candidate === 'string' && candidate) return candidate;
    if (candidate && typeof candidate === 'object') {
      const url = (candidate as JsonObject)['url'];
      if (typeof url === 'string' && url) return url;
    }
  }
  return undefined;
}

/** recipeYield may be a number, "4", "4 servings", "Serves 4-6", or an array of those. */
function parseYield(value: unknown): { servings?: number; yieldText?: string } {
  for (const candidate of toArray(value)) {
    if (typeof candidate === 'number' && candidate > 0) {
      return { servings: candidate, yieldText: String(candidate) };
    }
    if (typeof candidate === 'string') {
      const text = cleanText(candidate);
      const match = text.match(/\d+(?:\.\d+)?/);
      if (match) {
        const n = Number(match[0]);
        if (n > 0) return { servings: n, yieldText: text };
      }
    }
  }
  const first = toArray(value)[0];
  return typeof first === 'string' && first.trim() ? { yieldText: cleanText(first) } : {};
}

/**
 * recipeInstructions comes as a single string, an array of strings, HowToStep
 * objects, or HowToSection objects holding steps. Flatten all of it into one list,
 * keeping the section heading on each step.
 */
function flattenInstructions(value: unknown, section?: string): RecipeStep[] {
  const steps: RecipeStep[] = [];
  for (const item of toArray(value)) {
    if (typeof item === 'string') {
      // One string can hold the whole method, one step per line. Strip a leading
      // "1." / "2)" / "Step 3:" numbering, but not "1.5 cups" (needs a space after).
      for (const line of cleanText(item).split('\n')) {
        const text = line.replace(/^\s*(?:step\s*)?\d+[.):]\s+/i, '').trim();
        if (text) steps.push({ section, text });
      }
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const obj = item as JsonObject;
    const type = obj['@type'];
    const isSection = type === 'HowToSection' || (Array.isArray(type) && type.includes('HowToSection'));
    if (isSection || (obj['itemListElement'] && !obj['text'])) {
      const heading = cleanText(obj['name']) || section;
      steps.push(...flattenInstructions(obj['itemListElement'], heading));
      continue;
    }
    const text = cleanText(obj['text']) || cleanText(obj['name']);
    if (text) steps.push({ section, text });
  }
  return steps;
}
