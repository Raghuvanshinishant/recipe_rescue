import type { RecipeStep } from './recipe';

// Spot durations in a step ("bake for 25-30 minutes", "simmer 1 hour 30 minutes")
// so the panel can offer a timer. A range uses its lower bound: check early, not late.

const HOURS = String.raw`(?:hours?|hrs?|h)`;
const MINUTES = String.raw`(?:minutes?|mins?|m)`;
const NUM = String.raw`\d+(?:\.\d+)?`;

// "1 hour 30 minutes", "1 hr and 15 mins", "1h 30m": one timer, not two.
const COMBINED_RE = new RegExp(
  String.raw`(${NUM})\s*${HOURS}\s*(?:and\s*)?(\d+)\s*${MINUTES}(?![a-z])`,
  'gi',
);
const SINGLE_RE = new RegExp(
  String.raw`(${NUM})(?:\s*(?:-|–|to)\s*${NUM})?\s*(${HOURS}|${MINUTES})(?![a-z])`,
  'gi',
);

export function stepTimerMinutes(step: RecipeStep): number[] {
  return step.timerMinutes ?? findTimerMinutes(step.text);
}

export function findTimerMinutes(step: string): number[] {
  const found: number[] = [];
  const add = (minutes: number) => {
    const rounded = Math.round(minutes);
    if (rounded > 0 && rounded <= 24 * 60 && !found.includes(rounded)) found.push(rounded);
  };

  // Combined durations first, then blank them out so their parts are not
  // counted again as separate timers. Blanking keeps the other positions intact.
  const rest = step.replace(COMBINED_RE, (match, h: string, m: string) => {
    add(Number(h) * 60 + Number(m));
    return ' '.repeat(match.length);
  });
  for (const match of rest.matchAll(SINGLE_RE)) {
    const amount = Number(match[1]);
    const unit = (match[2] ?? '').toLowerCase();
    add(unit.startsWith('h') ? amount * 60 : amount);
  }
  return found;
}

export function formatCountdown(msLeft: number): string {
  const total = Math.max(0, Math.ceil(msLeft / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
