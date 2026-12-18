import { ALLERGEN_IDS, type HiddenFind } from './allergens';
import type { GenerateRequest } from './gemini';
import type { Schema } from './schema';
import { presentIngredients, presentSteps, type Presentation } from './present';
import type { Recipe } from './recipe';
import { parseLeadingQuantity } from './quantity';
import { ingredientName } from './shopping';
import { matchUnit } from './units';

/** Included verbatim in every system prompt that produces a recipe. */
export const LINE_RULES = `Write every ingredient as one line: the quantity first, in digits or a fraction like 1/2 or ½, then the unit as one of g, kg, ml, l, tsp, tbsp, cup, oz, lb, then the ingredient. Leave out the quantity only when the recipe gives none ("salt to taste").
Write one action per step.
Write times as a number of minutes or hours, and also give each step's timer lengths in minutes in timerMinutes.
Write oven temperatures with °C or °F.
Use only what the source says. Do not invent ingredients, quantities or steps.`;

export interface GeminiRecipe {
  found?: boolean;
  name: string;
  servings?: number;
  yieldText?: string;
  prepMinutes?: number;
  cookMinutes?: number;
  totalMinutes?: number;
  ingredients: { text: string; changed?: boolean; was?: string }[];
  steps: { section?: string; text: string; timerMinutes?: number[]; changed?: boolean }[];
  prep?: string[];
}

export const RECIPE_SCHEMA: Schema = {
  type: 'OBJECT',
  properties: {
    found: { type: 'BOOLEAN' },
    name: { type: 'STRING' },
    servings: { type: 'NUMBER' },
    yieldText: { type: 'STRING' },
    prepMinutes: { type: 'NUMBER' },
    cookMinutes: { type: 'NUMBER' },
    totalMinutes: { type: 'NUMBER' },
    ingredients: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { text: { type: 'STRING' }, changed: { type: 'BOOLEAN' }, was: { type: 'STRING' } },
        required: ['text'],
      },
    },
    steps: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          section: { type: 'STRING' },
          text: { type: 'STRING' },
          timerMinutes: { type: 'ARRAY', items: { type: 'NUMBER' } },
          changed: { type: 'BOOLEAN' },
        },
        required: ['text'],
      },
    },
    prep: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['found', 'name', 'ingredients', 'steps'],
};

/** A version is always a recipe, so it has no `found`. */
export const VERSION_SCHEMA: Schema = { ...RECIPE_SCHEMA, required: ['name', 'ingredients', 'steps'] };

/** What the schema cannot say: a recipe that was found has a name, ingredients and steps. */
export function checkRecipe(value: GeminiRecipe): string[] {
  if (value.found === false) return [];
  const errors: string[] = [];
  if (!value.name?.trim()) errors.push('$.name: a found recipe needs a name');
  if (!value.ingredients?.length) errors.push('$.ingredients: a found recipe needs at least one ingredient');
  if (!value.steps?.length) errors.push('$.steps: a found recipe needs at least one step');
  return errors;
}

export const MAX_PAGE_CHARS = 40_000;

/** Collapse runs of blank lines and cut to what we are willing to send. */
export function trimPageText(text: string): string {
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_PAGE_CHARS);
}

export function pageTextPrompt(page: { title: string; url: string; text: string }): GenerateRequest {
  return {
    system: `You read a web page and extract the one recipe on it. If the page has no recipe, set found to false and leave name empty and ingredients and steps empty.\n${LINE_RULES}`,
    parts: [{ text: `Page title: ${page.title}\nPage address: ${page.url}\n\n${trimPageText(page.text)}` }],
    schema: RECIPE_SCHEMA,
    check: checkRecipe,
  };
}

export function photoPrompt(image: { mimeType: string; data: string }): GenerateRequest {
  return {
    system: `You read a photo of a recipe (a cookbook page, a card, a screenshot) and extract the one recipe in it. If the photo shows no recipe, set found to false and leave name empty and ingredients and steps empty.\n${LINE_RULES}`,
    parts: [{ inlineData: image }, { text: 'Extract the recipe in this photo.' }],
    schema: RECIPE_SCHEMA,
    check: checkRecipe,
  };
}

export interface FixAnswer { fix: string[]; avoidNextTime?: string }

export const FIX_PROBLEMS = ['Too salty', 'Too spicy', 'Burning / sticking', 'Too thick', 'Too runny', 'Split / curdled'] as const;

export const FIX_SCHEMA: Schema = {
  type: 'OBJECT',
  properties: {
    fix: { type: 'ARRAY', items: { type: 'STRING' } },
    avoidNextTime: { type: 'STRING' },
  },
  required: ['fix'],
};

export function fixPrompt(recipe: Recipe, p: Presentation, stepIndex: number, problem: string): GenerateRequest {
  const ingredients = presentIngredients(recipe, p).map((l) => `- ${l}`).join('\n');
  const steps = presentSteps(recipe, p).map((s, i) => `${i + 1}. ${s.text}`).join('\n');
  const step = presentSteps(recipe, p)[stepIndex];
  return {
    system:
      'You are a calm cooking helper. Someone is partway through a recipe and something went wrong. Give 2 to 4 short, practical things to do right now, most useful first, in the fix list. If a short tip would stop it happening next time, put it in avoidNextTime; otherwise leave that out. Use only what the recipe lists; do not invent ingredients they may not have unless you say they are optional.',
    parts: [
      {
        text: `Recipe: ${recipe.name}\n\nIngredients:\n${ingredients}\n\nMethod:\n${steps}\n\nThey are on Step ${stepIndex + 1}: ${step?.text ?? ''}\n\nWhat went wrong: ${problem}`,
      },
    ],
    schema: FIX_SCHEMA,
    check: (v: FixAnswer) => (v.fix.some((f) => f.trim()) ? [] : ['$.fix: give at least one thing to do']),
  };
}

// ------------------------------------------------------------------ versions

export type VersionRequest =
  | { kind: 'diet'; diet: 'Vegetarian' | 'Vegan' | 'Jain' | 'Low-oil' }
  | { kind: 'swap'; index: number; have?: string }
  | { kind: 'equipment'; equipment: 'Air fryer' | 'Pressure cooker' | 'Instant Pot' | 'Oven' | 'Stovetop' }
  | { kind: 'translate'; language: string }
  | { kind: 'rewrite' };

/** The ingredient's name without its quantity and unit: "200 ml cream" → "cream". */
function nameOfLine(line: string): string {
  const q = parseLeadingQuantity(line);
  const unit = q ? matchUnit(q.rest) : null;
  return ingredientName(unit ? unit.after : q ? q.rest : line) || line;
}

/** Short name of a version: 'Vegetarian', 'Without cream', 'Air fryer', 'हिन्दी', 'Step by step'. */
export function versionLabel(base: Recipe, req: VersionRequest): string {
  switch (req.kind) {
    case 'diet':
      return req.diet;
    case 'swap':
      return `Without ${nameOfLine(base.ingredients[req.index] ?? '')}`;
    case 'equipment':
      return req.equipment;
    case 'translate':
      return req.language === 'Hindi' ? 'हिन्दी' : req.language;
    case 'rewrite':
      return 'Step by step';
  }
}

function versionTask(base: Recipe, req: VersionRequest): string {
  switch (req.kind) {
    case 'diet':
      return `Change this recipe so it is ${req.diet}. Replace only the ingredients that break that diet, and adjust any step they affect.`;
    case 'swap': {
      const line = base.ingredients[req.index] ?? '';
      const have = req.have?.trim();
      return `Make this recipe without this ingredient: "${line}".${have ? ` The cook says: "${have}". Use that where it fits.` : ' Pick the closest common substitute.'} Adjust any step the swap affects.`;
    }
    case 'equipment':
      return `Rewrite this recipe to be cooked in a ${req.equipment}. Change temperatures, times and steps as needed, and set changed on every step you altered.`;
    case 'translate':
      return `Translate this recipe into ${req.language}. Keep the quantity and the unit abbreviation untranslated at the start of each ingredient line. Translate the name, the ingredient names and the steps. Return exactly ${base.ingredients.length} ingredient lines, one for each line below, in the same order.`;
    case 'rewrite':
      return 'Rewrite the method as short, clear steps, one action each, and list the preparation to do before cooking (chopping, soaking, measuring) in prep. Keep the ingredients exactly as they are. Set changed on every step you altered.';
  }
}

function markingRule(req: VersionRequest): string {
  switch (req.kind) {
    case 'diet':
    case 'swap':
      return 'Mark each ingredient line you changed with changed: true and put the original line in was. Leave every other line exactly as given.';
    case 'equipment':
    case 'rewrite':
      return 'Leave the ingredient lines exactly as given and do not mark them. Mark each step you changed with changed: true.';
    case 'translate':
      return 'Do not set changed or was on anything. Return the same number of ingredient lines, in the same order.';
  }
}

/**
 * A full recipe in VERSION_SCHEMA. Which lines carry marks depends on the kind (see markingRule):
 * diet and swap mark ingredient lines with changed/was, equipment and rewrite mark steps,
 * translate marks nothing.
 */
export function versionPrompt(base: Recipe, req: VersionRequest): GenerateRequest {
  const ingredients = base.ingredients.map((l, i) => `${i + 1}. ${l}`).join('\n');
  const steps = base.steps.map((s, i) => `${i + 1}. ${s.text}`).join('\n');
  return {
    system: `You adapt a recipe. Answer with the whole adapted recipe.\n${markingRule(req)}\n${LINE_RULES}`,
    parts: [
      {
        text: `${versionTask(base, req)}\n\nRecipe: ${base.name}${base.servings ? `\nServings: ${base.servings}` : ''}\n\nIngredients:\n${ingredients}\n\nMethod:\n${steps}`,
      },
    ],
    schema: VERSION_SCHEMA,
    check: checkRecipe,
  };
}

// ------------------------------------------------------------------ hidden allergens

export const HIDDEN_ALLERGEN_SCHEMA: Schema = {
  type: 'OBJECT',
  properties: {
    finds: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          index: { type: 'NUMBER' },
          allergen: { type: 'STRING', enum: [...ALLERGEN_IDS] },
          reason: { type: 'STRING' },
        },
        required: ['index', 'allergen', 'reason'],
      },
    },
  },
  required: ['finds'],
};

export function hiddenAllergenPrompt(recipe: Recipe): GenerateRequest {
  const lines = recipe.ingredients.map((l, i) => `${i}. ${l}`).join('\n');
  return {
    system:
      'You check a recipe for allergens hidden inside compound or packaged ingredients, such as store-bought pesto (pine nuts, cheese), Worcestershire sauce (fish), curry paste (shrimp), stock cubes (celery, gluten), mayonnaise (egg). Only report an allergen that the ingredient\'s name does not already state and that a typical version of it commonly contains. Use the allergen ids you are given. Give the ingredient line number exactly as listed (the numbering starts at 0) and a short reason. If there are none, return an empty finds list. Do not guess beyond what the ingredient commonly contains.',
    parts: [{ text: `Recipe: ${recipe.name}\n\nIngredients (line number first):\n${lines}` }],
    schema: HIDDEN_ALLERGEN_SCHEMA,
  };
}

export interface HiddenAllergenAnswer { finds: HiddenFind[] }

// ------------------------------------------------------------------ tags

export const TAG_VOCABULARY: string[] = [
  'indian', 'north indian', 'south indian', 'gujarati', 'bengali', 'punjabi', 'italian', 'chinese', 'thai', 'mexican',
  'middle eastern', 'continental', 'baking', 'breakfast', 'lunch', 'dinner', 'snack', 'dessert', 'drink', 'side',
  'vegetarian', 'vegan', 'jain', 'egg-free', 'gluten-free', 'quick', 'weeknight', 'weekend project',
];

export const TAG_SCHEMA: Schema = {
  type: 'OBJECT',
  properties: { tags: { type: 'ARRAY', items: { type: 'STRING' } } },
  required: ['tags'],
};

export interface TagAnswer { tags: string[] }

export function tagPrompt(recipe: Recipe): GenerateRequest {
  const ingredients = recipe.ingredients.map((l) => `- ${l}`).join('\n');
  return {
    system: `You label a recipe so it can be found later. Give 3 to 6 short lowercase tags. Prefer tags from this list: ${TAG_VOCABULARY.join(', ')}. Add one more tag for the main ingredient (for example "paneer" or "chickpea"). Only use a diet tag (vegetarian, vegan, jain, egg-free, gluten-free) if the ingredients make it true.`,
    parts: [{ text: `Recipe: ${recipe.name}\n\nIngredients:\n${ingredients}` }],
    schema: TAG_SCHEMA,
  };
}
