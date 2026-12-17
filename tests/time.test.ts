import { describe, expect, it } from 'vitest';
import { formatMinutes, parseDurationMinutes } from '../src/lib/duration';
import { findTimerMinutes, formatCountdown } from '../src/lib/timers';

describe('parseDurationMinutes', () => {
  it.each([
    ['PT45M', 45],
    ['PT1H30M', 90],
    ['PT90M', 90],
    ['P0DT0H20M', 20],
    ['P1D', 1440],
    ['PT30S', 1],
  ])('%s → %d', (iso, minutes) => {
    expect(parseDurationMinutes(iso)).toBe(minutes);
  });

  it.each([['PT0M'], ['45 minutes'], [''], [undefined], [45]])('rejects %s', (value) => {
    expect(parseDurationMinutes(value)).toBeUndefined();
  });
});

describe('formatMinutes', () => {
  it('formats minutes and hours', () => {
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(60)).toBe('1 h');
    expect(formatMinutes(95)).toBe('1 h 35 min');
  });
});

describe('findTimerMinutes', () => {
  it.each([
    ['Bake for 25-30 minutes.', [25]],
    ['Simmer 1 hour, then rest 10 mins.', [60, 10]],
    ['Whip until stiff, about 4 min.', [4]],
    ['Chill for 1.5 hrs.', [90]],
    ['Preheat the oven to 180°C.', []],
    ['Add 2 more cups of water.', []],
  ])('%s', (step, expected) => {
    expect(findTimerMinutes(step)).toEqual(expected);
  });
});

describe('formatCountdown', () => {
  it('formats mm:ss and h:mm:ss', () => {
    expect(formatCountdown(65_000)).toBe('1:05');
    expect(formatCountdown(3_725_000)).toBe('1:02:05');
    expect(formatCountdown(-5)).toBe('0:00');
  });
});
