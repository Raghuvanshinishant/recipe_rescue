import { formatQuantity, parseLeadingQuantity, trimDecimals } from './quantity';

// Scale an ingredient line and optionally convert its unit.
//
// Conversions are volume↔volume and mass↔mass only. Cups → grams needs the
// ingredient's density (a cup of flour is not a cup of sugar), which is a v2 job.
// Teaspoons and tablespoons are left alone in both systems: metric kitchens use
// them too.

export type UnitSystem = 'original' | 'metric' | 'us';

export type Kind = 'volume' | 'mass';
export type UnitId = 'tsp' | 'tbsp' | 'cup' | 'floz' | 'ml' | 'l' | 'oz' | 'lb' | 'g' | 'kg';

export interface UnitDef {
  id: UnitId;
  kind: Kind;
  /** Size in millilitres (volume) or grams (mass). */
  base: number;
  system: 'metric' | 'us' | 'both';
  singular: string;
  plural: string;
}

export const UNITS: Record<UnitId, UnitDef> = {
  tsp: { id: 'tsp', kind: 'volume', base: 4.929, system: 'both', singular: 'tsp', plural: 'tsp' },
  tbsp: { id: 'tbsp', kind: 'volume', base: 14.787, system: 'both', singular: 'tbsp', plural: 'tbsp' },
  cup: { id: 'cup', kind: 'volume', base: 236.588, system: 'us', singular: 'cup', plural: 'cups' },
  floz: { id: 'floz', kind: 'volume', base: 29.574, system: 'us', singular: 'fl oz', plural: 'fl oz' },
  ml: { id: 'ml', kind: 'volume', base: 1, system: 'metric', singular: 'ml', plural: 'ml' },
  l: { id: 'l', kind: 'volume', base: 1000, system: 'metric', singular: 'L', plural: 'L' },
  oz: { id: 'oz', kind: 'mass', base: 28.3495, system: 'us', singular: 'oz', plural: 'oz' },
  lb: { id: 'lb', kind: 'mass', base: 453.592, system: 'us', singular: 'lb', plural: 'lb' },
  g: { id: 'g', kind: 'mass', base: 1, system: 'metric', singular: 'g', plural: 'g' },
  kg: { id: 'kg', kind: 'mass', base: 1000, system: 'metric', singular: 'kg', plural: 'kg' },
};

// Order matters: "fl oz" before "oz". `(?![a-z])` stops "g" matching "garlic"
// and "l" matching "large".
const UNIT_PATTERNS: ReadonlyArray<readonly [RegExp, UnitId]> = [
  [/^(?:fl\.?\s*oz\.?|fluid\s+ounces?)(?![a-z])/i, 'floz'],
  [/^(?:tablespoons?|tbsps?\.?|tbs\.?)(?![a-z])/i, 'tbsp'],
  [/^(?:teaspoons?|tsps?\.?)(?![a-z])/i, 'tsp'],
  [/^cups?(?![a-z])/i, 'cup'],
  [/^(?:millilit(?:er|re)s?|ml)(?![a-z])/i, 'ml'],
  [/^(?:lit(?:er|re)s?|l)(?![a-z])/i, 'l'],
  [/^(?:ounces?|oz\.?)(?![a-z])/i, 'oz'],
  [/^(?:pounds?|lbs?\.?)(?![a-z])/i, 'lb'],
  [/^(?:kilograms?|kgs?)(?![a-z])/i, 'kg'],
  [/^(?:grams?|gms?|g)(?![a-z])/i, 'g'],
];

export function matchUnit(rest: string): { unit: UnitDef; after: string } | null {
  const trimmed = rest.trimStart();
  for (const [pattern, id] of UNIT_PATTERNS) {
    const m = trimmed.match(pattern);
    if (m) return { unit: UNITS[id], after: trimmed.slice(m[0].length) };
  }
  return null;
}

/** Scale the line's leading quantity by `factor` and express it in `system`. */
export function transformLine(line: string, factor: number, system: UnitSystem): string {
  if (factor === 1 && system === 'original') return line;
  const q = parseLeadingQuantity(line);
  if (!q) return line;

  const min = q.min * factor;
  const max = q.max !== undefined ? q.max * factor : undefined;
  const matched = matchUnit(q.rest);

  if (!matched) {
    return q.lead + formatRange(min, max, formatQuantity) + q.rest;
  }

  const target = chooseTarget(matched.unit, min, system);
  const convert = (n: number) => (n * matched.unit.base) / target.base;
  const converted = target !== matched.unit;
  const fmt =
    target.system === 'metric' ? formatMetric : converted ? formatMeasuringSet : formatQuantity;
  const lo = convert(min);
  const hi = max !== undefined ? convert(max) : undefined;
  // Decide singular/plural on the number as shown: 1.06 shows as "1" → "1 cup".
  const largest = hi ?? lo;
  const label = largest > 1 && fmt(largest) !== '1' ? target.plural : target.singular;
  return `${q.lead}${formatRange(lo, hi, fmt)} ${label}${matched.after}`;
}

function formatRange(min: number, max: number | undefined, fmt: (n: number) => string): string {
  return max === undefined ? fmt(min) : `${fmt(min)}–${fmt(max)}`;
}

function chooseTarget(unit: UnitDef, amount: number, system: UnitSystem): UnitDef {
  if (system === 'original' || unit.system === 'both' || unit.system === system) return unit;
  const base = amount * unit.base;
  if (system === 'metric') {
    if (unit.kind === 'volume') return base >= 1000 ? UNITS.l : UNITS.ml;
    return base >= 1000 ? UNITS.kg : UNITS.g;
  }
  if (unit.kind === 'volume') {
    if (base < UNITS.tbsp.base) return UNITS.tsp;
    if (base < UNITS.cup.base / 4) return UNITS.tbsp;
    return UNITS.cup;
  }
  return base >= UNITS.lb.base ? UNITS.lb : UNITS.oz;
}

/**
 * A converted US amount snaps to the nearest ⅛, the smallest common measuring
 * cup or spoon: 250 ml is "1 cup", not "1.06 cups". Conversion is approximate
 * anyway; a precise-looking decimal would only suggest otherwise.
 */
function formatMeasuringSet(n: number): string {
  return formatQuantity(n < 10 ? Math.max(Math.round(n * 8), 1) / 8 : n);
}

/** 7.4 → "7.4", 236.6 → "235", 1.25 (L/kg) → "1.25". Round ml/g to a sensible step. */
export function formatMetric(n: number): string {
  if (n < 10) return trimDecimals(n, n < 1 ? 2 : 1);
  if (n < 50) return String(Math.round(n));
  return String(Math.round(n / 5) * 5);
}
