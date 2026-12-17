// Leading quantities on ingredient lines: "2 cups", "1 1/2 tsp", "½ onion",
// "1½ cups", "2-3 cloves", "2 to 3 cloves", "400g". Only the quantity at the start
// of the line is touched; "2 (14 oz) cans" scales the 2 and leaves the 14 alone.

const UNICODE_FRACTIONS: Record<string, string> = {
  '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4',
  '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5', '⅙': '1/6',
  '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
};
const GLYPH_CLASS = Object.keys(UNICODE_FRACTIONS).join('');
// A digit directly before a glyph ("1½", "1 ½") makes a mixed number. Whitespace is
// consumed only together with that digit, so "about ½" keeps its space.
const GLYPH_RE = new RegExp(`(?:(\\d)\\s*)?([${GLYPH_CLASS}])`, 'g');

export function normaliseFractions(s: string): string {
  return s
    .replace(/⁄/g, '/') // FRACTION SLASH, as in 1⁄2
    .replace(GLYPH_RE, (_m, whole: string | undefined, glyph: string) => {
      const frac = UNICODE_FRACTIONS[glyph] ?? glyph;
      return whole ? `${whole} ${frac}` : frac;
    });
}

const NUM = String.raw`\d+\s+\d+/\d+|\d+/\d+|\d+(?:\.\d+)?`;
const LEADING_RE = new RegExp(String.raw`^(\s*)(${NUM})(?:\s*(?:-|–|—|to)\s*(${NUM}))?`, 'i');

export interface LeadingQuantity {
  /** Whitespace before the quantity. */
  lead: string;
  min: number;
  /** Upper end of a range ("2-3"). */
  max?: number;
  /** Everything after the quantity, including the unit and its leading space. */
  rest: string;
}

export function parseLeadingQuantity(line: string): LeadingQuantity | null {
  const text = normaliseFractions(line);
  const match = text.match(LEADING_RE);
  if (!match) return null;
  const [whole, lead = '', minText = '', maxText] = match;
  const min = toNumber(minText);
  if (min === null) return null;
  const max = maxText !== undefined ? toNumber(maxText) : null;
  // "1-1/2 cups" is a US way of writing 1½, not a range from 1 down to ½.
  if (max !== null && max < 1 && maxText?.includes('/') && !minText.includes('/')) {
    return { lead, min: min + max, rest: text.slice(whole.length) };
  }
  return {
    lead,
    min,
    ...(max !== null ? { max } : {}),
    rest: text.slice(whole.length),
  };
}

function toNumber(token: string): number | null {
  const mixed = token.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  const frac = token.match(/^(\d+)\/(\d+)$/);
  let n: number;
  if (mixed) n = Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  else if (frac) n = Number(frac[1]) / Number(frac[2]);
  else n = parseFloat(token);
  return Number.isFinite(n) ? n : null;
}

const GLYPHS: ReadonlyArray<readonly [number, string]> = [
  [1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'],
  [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [7 / 8, '⅞'],
];
const SNAP = 0.03;

/**
 * Kitchen-friendly number: 1.5 → "1½", 0.333 → "⅓", 2.0 → "2", 533.3 → "533".
 * Falls back to two decimals when no common fraction is close.
 */
export function formatQuantity(n: number): string {
  if (n <= 0) return '0';
  if (n >= 10) return String(Math.round(n));
  if (n < 0.1) return trimDecimals(n, 2);
  const whole = Math.floor(n);
  const frac = n - whole;
  if (frac < SNAP) return String(whole);
  if (frac > 1 - SNAP) return String(whole + 1);
  for (const [value, glyph] of GLYPHS) {
    if (Math.abs(frac - value) < SNAP) return whole ? `${whole}${glyph}` : glyph;
  }
  return trimDecimals(n, 2);
}

export function trimDecimals(n: number, places: number): string {
  return String(Number(n.toFixed(places)));
}
