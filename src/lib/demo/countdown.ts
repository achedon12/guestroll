const MINUTE = 60_000;

/**
 * How long until the demo resets, in the visitor's language: "in 23 minutes",
 * "in 3 hours". Never less than a minute: the banner says nothing once the
 * time has passed.
 */
export function resetIn(locale: string, ms: number): string {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "always" });
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  return minutes < 90 ? format.format(minutes, "minute") : format.format(Math.round(minutes / 60), "hour");
}
