import type { UnitSystem } from './units';

// Oven and cooking temperatures inside step text: "350°F", "180 °C", "200C",
// "425 degrees F". With a degree sign or the word "degrees", any 2-3 digit number
// counts; with a bare C/F it must be 3 digits, so "2 C" (cups) is never touched.

const TEMP_RE =
  /\b(\d{2,3})(?:\s*(?:°|º|˚)\s*|\s*degrees?\s*)(C|F|Celsius|Fahrenheit)\b|\b(\d{3})\s?(C|F)\b/gi;

type Scale = 'C' | 'F';

export function convertTemperatures(text: string, system: UnitSystem): string {
  if (system === 'original') return text;
  const target: Scale = system === 'metric' ? 'C' : 'F';

  // A step that already gives both ("180°C (350°F)") reads fine as it is;
  // converting would print the same temperature twice.
  const scales = new Set<Scale>();
  for (const m of text.matchAll(TEMP_RE)) scales.add(scaleOf(m[2] ?? m[4] ?? ''));
  if (scales.size > 1) return text;

  return text.replace(TEMP_RE, (match, n1?: string, u1?: string, n2?: string, u2?: string) => {
    const value = Number(n1 ?? n2);
    const from = scaleOf(u1 ?? u2 ?? '');
    if (from === target) return match;
    const converted = from === 'F' ? toCelsius(value) : toFahrenheit(value);
    return `${converted}°${target}`;
  });
}

function scaleOf(unit: string): Scale {
  return unit[0]?.toUpperCase() === 'F' ? 'F' : 'C';
}

/** Oven dials: °C to the nearest 10 above 100 (350°F → 180°C), else nearest 5. */
export function toCelsius(f: number): number {
  const c = ((f - 32) * 5) / 9;
  return c >= 100 ? Math.round(c / 10) * 10 : Math.round(c / 5) * 5;
}

/** Oven dials: °F to the nearest 25 above 200 (180°C → 350°F), else nearest 5. */
export function toFahrenheit(c: number): number {
  const f = (c * 9) / 5 + 32;
  return f >= 200 ? Math.round(f / 25) * 25 : Math.round(f / 5) * 5;
}
