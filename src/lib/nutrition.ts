import type { JsonObject } from './jsonld';
import { trimDecimals } from './quantity';
import { cleanText } from './text';

// schema.org NutritionInformation, as the page publishes it. Values are per
// serving (schema.org's definition), so scaling the recipe changes the number of
// servings, never the per-serving figures. Only the total for the batch moves.
//
// Pages write values loosely: "320 kcal", "320 calories", "320", "1,340 kJ",
// "12 g", "12.5g", "450 mg". Each is read into one fixed unit.

export interface Nutrition {
  /** kcal per serving. */
  calories?: number;
  /** As the page describes one serving ("1 cup", "1/6 of the cake"). */
  servingSize?: string;
  /** Grams per serving. */
  protein?: number;
  carbs?: number;
  fat?: number;
  saturatedFat?: number;
  fibre?: number;
  sugar?: number;
  /** Milligrams per serving. */
  sodium?: number;
}

const GRAM_FIELDS = {
  protein: 'proteinContent',
  carbs: 'carbohydrateContent',
  fat: 'fatContent',
  saturatedFat: 'saturatedFatContent',
  fibre: 'fiberContent',
  sugar: 'sugarContent',
} as const;

export function parseNutrition(value: unknown): Nutrition | undefined {
  const node = (Array.isArray(value) ? value[0] : value) as JsonObject | undefined;
  if (!node || typeof node !== 'object') return undefined;

  const result: Nutrition = {};
  const calories = parseEnergy(node['calories']);
  if (calories !== undefined) result.calories = calories;
  const servingSize = cleanText(node['servingSize']);
  if (servingSize) result.servingSize = servingSize;
  for (const [key, field] of Object.entries(GRAM_FIELDS) as Array<[keyof typeof GRAM_FIELDS, string]>) {
    const grams = parseMass(node[field], 'g');
    if (grams !== undefined) result[key] = grams;
  }
  const sodium = parseMass(node['sodiumContent'], 'mg');
  if (sodium !== undefined) result.sodium = sodium;

  const { servingSize: _size, ...values } = result;
  return Object.keys(values).length ? result : undefined;
}

/** "320 kcal" | "320 calories" | 320 | "1,340 kJ" → kcal. */
export function parseEnergy(value: unknown): number | undefined {
  const parsed = numberAndUnit(value);
  if (!parsed) return undefined;
  const kcal = /^kj|kilojoule/.test(parsed.unit) ? parsed.n / 4.184 : parsed.n;
  return kcal > 0 && kcal < 10_000 ? Math.round(kcal) : undefined;
}

/** "12 g" | "12.5g" | "450 mg" | "0.4 g" → the target unit. A bare number is taken as the target unit. */
export function parseMass(value: unknown, target: 'g' | 'mg'): number | undefined {
  const parsed = numberAndUnit(value);
  if (!parsed) return undefined;
  const unit = /^(?:mg|milligram)/.test(parsed.unit) ? 'mg' : /^(?:g|gram)/.test(parsed.unit) ? 'g' : target;
  const n = unit === target ? parsed.n : unit === 'g' ? parsed.n * 1000 : parsed.n / 1000;
  return n >= 0 && n < 100_000 ? Number(trimDecimals(n, 1)) : undefined;
}

function numberAndUnit(value: unknown): { n: number; unit: string } | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? { n: value, unit: '' } : undefined;
  if (typeof value !== 'string') return undefined;
  const match = value.replace(/,/g, '').trim().toLowerCase().match(/^(?:about\s+)?(\d+(?:\.\d+)?)\s*([a-z]*)/);
  if (!match) return undefined;
  return { n: Number(match[1]), unit: match[2] ?? '' };
}

/** Values for display, in a fixed order, skipping what the page left out. */
export function nutritionFacts(n: Nutrition): Array<{ label: string; value: string }> {
  const rows: Array<[string, number | undefined, string]> = [
    ['Protein', n.protein, 'g'],
    ['Carbs', n.carbs, 'g'],
    ['Fat', n.fat, 'g'],
    ['Sat. fat', n.saturatedFat, 'g'],
    ['Fibre', n.fibre, 'g'],
    ['Sugar', n.sugar, 'g'],
    ['Sodium', n.sodium, 'mg'],
  ];
  return rows
    .filter((row): row is [string, number, string] => row[1] !== undefined)
    .map(([label, value, unit]) => ({ label, value: `${trimDecimals(value, 1)} ${unit}` }));
}
