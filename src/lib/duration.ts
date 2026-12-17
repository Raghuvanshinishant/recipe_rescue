// schema.org times are ISO 8601 durations: PT1H30M, PT90M, P0DT0H20M.

const ISO_DURATION =
  /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i;

/** Minutes in an ISO 8601 duration, or undefined when absent, malformed or zero. */
export function parseDurationMinutes(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const match = value.trim().match(ISO_DURATION);
  if (!match) return undefined;
  const [, d, h, m, s] = match;
  const minutes = Number(d ?? 0) * 1440 + Number(h ?? 0) * 60 + Number(m ?? 0) + Number(s ?? 0) / 60;
  const rounded = Math.round(minutes);
  return rounded > 0 ? rounded : undefined;
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
