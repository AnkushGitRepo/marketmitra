import { PROVIDERS } from '@/lib/ai/providerCatalog';

// How the admin users page writes numbers and times (#652). Indian grouping, "—" for anything unknown, India time (design kit §4.2, §9).

const IST = 'Asia/Kolkata';
const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const formatCount = (n: number | null): string => (n === null ? '—' : n.toLocaleString('en-IN'));

export function formatShare(share: number | null): string {
  if (share === null) return '—';
  if (share === 0) return '0%';
  const percent = Math.round(share * 100);
  return percent < 1 ? '<1%' : `${percent}%`;
}

export function formatCompact(n: number | null): string {
  if (n === null) return '—';
  if (n >= 1e7) return `${+(n / 1e7).toFixed(1)} Cr`;
  if (n >= 1e5) return `${+(n / 1e5).toFixed(1)} L`;
  return formatCount(n);
}

export function relativeAge(iso: string | null, now: Date): string {
  if (iso === null) return '—';
  const age = now.getTime() - new Date(iso).getTime();
  if (age < MIN) return 'just now';
  if (age < HOUR) return `${Math.floor(age / MIN)} min ago`;
  if (age < DAY) return `${Math.floor(age / HOUR)} h ago`;
  if (age < 30 * DAY) return `${Math.floor(age / DAY)} d ago`;
  if (age < 365 * DAY) return `${Math.floor(age / (30 * DAY))} mo ago`;
  return `${Math.floor(age / (365 * DAY))} y ago`;
}

export function formatDay(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: IST, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
}

export function formatDateTime(iso: string): string {
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: IST, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
  return `${formatDay(iso)}, ${time} IST`;
}

export const providerLabel = (provider: string): string => (PROVIDERS as Readonly<Record<string, { label: string }>>)[provider]?.label ?? provider;
