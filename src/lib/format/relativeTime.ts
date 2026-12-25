// "How long ago" labels. Pure: the clock is passed in (defaulting to now for UI callers). The dashboard's
// bare "5m" form lives in `@/lib/dashboard/relativeTime`.

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** "just now", "5m ago", "3h ago", "2d ago" (rounded), then a date in `dateFormat` from 30 days. */
export function shortAgo(value: Date | string, dateFormat: Intl.DateTimeFormatOptions, now: Date = new Date()): string {
  const then = new Date(value);
  const secs = Math.round((now.getTime() - then.getTime()) / 1000);
  if (secs < 45) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return then.toLocaleDateString('en-IN', dateFormat);
}

/** The age on a news headline: minutes (at least 1) under an hour, then hours, days, and a date from 30 days. */
export function newsAge(iso: string, now: Date = new Date()): string {
  const secs = Math.round((now.getTime() - new Date(iso).getTime()) / 1000);
  if (secs < 3600) return `${Math.max(1, Math.round(secs / 60))}m ago`;
  const hrs = Math.round(secs / 3600);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/** "just now", "1 min ago", "3 hours ago" (floored), from an age in milliseconds. */
export function wordsAgo(ageMs: number, minuteWord: 'min' | 'minute'): string {
  if (ageMs < MINUTE_MS) return 'just now';
  const plural = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (ageMs < HOUR_MS) return plural(Math.floor(ageMs / MINUTE_MS), minuteWord);
  if (ageMs < DAY_MS) return plural(Math.floor(ageMs / HOUR_MS), 'hour');
  return plural(Math.floor(ageMs / DAY_MS), 'day');
}
