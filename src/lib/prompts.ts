import type { GenerateRequest } from './gemini';
import { presentIngredients, presentSteps, type Presentation } from './present';
import type { Recipe } from './recipe';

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

export const RECIPE_SCHEMA = {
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
  };
}

export function photoPrompt(image: { mimeType: string; data: string }): GenerateRequest {
  return {
    system: `You read a photo of a recipe (a cookbook page, a card, a screenshot) and extract the one recipe in it. If the photo shows no recipe, set found to false and leave name empty and ingredients and steps empty.\n${LINE_RULES}`,
    parts: [{ inlineData: image }, { text: 'Extract the recipe in this photo.' }],
    schema: RECIPE_SCHEMA,
  };
}

export interface FixAnswer { fix: string[]; avoidNextTime?: string }

export const FIX_PROBLEMS = ['Too salty', 'Too spicy', 'Burning / sticking', 'Too thick', 'Too runny', 'Split / curdled'] as const;

export const FIX_SCHEMA = {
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
  };
}
