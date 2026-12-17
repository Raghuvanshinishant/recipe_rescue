import { parseLeadingQuantity } from './quantity';
import { matchUnit } from './units';

// "I only have 300 g paneer": scale the whole recipe from one ingredient.
// The amount is entered in the recipe's own unit for that line, so no conversion
// is involved and the factor is a plain ratio.

export interface ScalableIngredient {
  /** Quantity the recipe asks for (lower end of a range). */
  amount: number;
  /** The recipe's unit for this line ("g", "cups"), or what is being counted ("onion"). */
  unitLabel: string;
}

export function scalableIngredient(line: string): ScalableIngredient | null {
  const q = parseLeadingQuantity(line);
  if (!q || q.min <= 0) return null;
  const unit = matchUnit(q.rest);
  if (unit) return { amount: q.min, unitLabel: q.min > 1 ? unit.unit.plural : unit.unit.singular };
  // No unit: the thing itself is counted ("2 large onions, sliced" → "large onions").
  const counted = q.rest.split(/[,(]/)[0]?.trim() ?? '';
  return { amount: q.min, unitLabel: counted };
}

/** Factor that turns the recipe's amount into what the user has, or null if unusable. */
export function factorFromAmount(line: string, have: string): number | null {
  const ingredient = scalableIngredient(line);
  const parsed = parseLeadingQuantity(have);
  if (!ingredient || !parsed || parsed.min <= 0) return null;
  const factor = parsed.min / ingredient.amount;
  return factor >= 0.05 && factor <= 50 ? factor : null;
}
