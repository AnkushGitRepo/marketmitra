import type { MailingCategory } from '@/lib/mailings/categories';

// The admin users page (#652, ADR 0116). Everything here is pure: the users, the grouped counts and the clock come in as parameters, so
// it is tested without Clerk or a database. A source that could not be read arrives as null and leaves its figures null ("—" on screen),
// never zero. Only names, dates, status and counts leave this module; never content, holdings values or key text.

export const FEATURES = ['holdings', 'watchlists', 'alerts', 'mitra', 'notes', 'analysts', 'tokens'] as const;
export type Feature = (typeof FEATURES)[number];

export const FEATURE_LABEL: Readonly<Record<Feature, string>> = {
  holdings: 'Holdings',
  watchlists: 'Watchlists',
  alerts: 'Alerts',
  mitra: 'Mitra questions',
  notes: 'Notes',
  analysts: 'Analysts',
  tokens: 'API tokens',
};

export interface AccountUser {
  readonly id: string;
  readonly name: string | null;
  readonly email: string | null;
  /** Milliseconds since the epoch (Clerk's own). */
  readonly createdAt: number;
  readonly lastActiveAt: number | null;
  readonly banned: boolean;
}

export interface SettingsTotals {
  readonly optIns: Readonly<Record<MailingCategory, number>>;
  readonly alertEmailsOff: number;
  readonly channels: { readonly slack: number; readonly telegram: number; readonly whatsapp: number; readonly webhook: number };
}

export type LifecycleStatus = 'deactivated' | 'pending_deletion';

export interface UserReportInput {
  readonly users: readonly AccountUser[];
  /** Clerk's own count; larger than `users.length` when the list was cut off. */
  readonly totalUsers: number;
  /** userId → how many of the thing they have. A missing feature means its source could not be read. */
  readonly counts: Partial<Record<Feature, ReadonlyMap<string, number>>>;
  /** userId → the provider of each enabled key (one entry per key). Null when the keys could not be read. */
  readonly keys: ReadonlyMap<string, readonly string[]> | null;
  /** userId → AI calls and tokens in the last 7 days. Null when unreadable. */
  readonly aiUse: ReadonlyMap<string, { readonly calls: number; readonly tokens: number }> | null;
  readonly settings: SettingsTotals | null;
  readonly lifecycle: ReadonlyMap<string, LifecycleStatus> | null;
  readonly now: Date;
}

export type ActivityKey = 'h24' | 'd7' | 'd30' | 'older' | 'none';
export type PersonStatus = 'active' | 'deactivated' | 'pending_deletion' | 'banned';

export interface PersonRow {
  readonly id: string;
  readonly name: string | null;
  readonly email: string | null;
  readonly joinedAt: string;
  readonly lastActiveAt: string | null;
  readonly status: PersonStatus;
  readonly hasKey: boolean | null;
  readonly providers: readonly string[];
  readonly aiCalls7d: number | null;
  readonly counts: Readonly<Record<Feature, number | null>>;
}

export interface AdoptionRow {
  readonly feature: Feature;
  readonly label: string;
  readonly users: number | null;
  readonly share: number | null;
  readonly median: number | null;
  readonly max: number | null;
}

export interface Milestone {
  readonly key: 'signedUp' | 'key' | 'holding' | 'alert' | 'mitra' | 'returned';
  readonly label: string;
  readonly users: number | null;
  readonly share: number | null;
}

export interface KeySection {
  readonly withKey: number;
  readonly withoutKey: number;
  readonly multipleKeys: number;
  readonly providers: readonly { readonly provider: string; readonly users: number }[];
  readonly aiCalls7d: number | null;
  readonly aiTokens7d: number | null;
  readonly keyHoldersUsingAi: number | null;
}

export interface UserReport {
  readonly asOf: string;
  readonly truncated: boolean;
  readonly headline: {
    readonly total: number;
    readonly joinedToday: number;
    readonly joined7d: number;
    readonly joined30d: number;
    readonly active24h: number;
    readonly active7d: number;
    readonly active30d: number;
    readonly withKey: number | null;
  };
  readonly signups: readonly { readonly day: string; readonly count: number }[];
  readonly activity: readonly { readonly key: ActivityKey; readonly label: string; readonly count: number }[];
  readonly keys: KeySection | null;
  readonly adoption: readonly AdoptionRow[];
  readonly milestones: readonly Milestone[];
  readonly preferences: SettingsTotals | null;
  readonly accounts: { readonly deactivated: number | null; readonly pendingDeletion: number | null };
  readonly people: readonly PersonRow[];
}

const DAY = 24 * 3600 * 1000;
const SIGNUP_DAYS = 30;
const IST = 'Asia/Kolkata';

const istDay = (ms: number): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

const daysEndingAt = (todayKey: string, n: number): string[] => {
  const base = new Date(`${todayKey}T00:00:00Z`).getTime();
  return Array.from({ length: n }, (_, i) => new Date(base - (n - 1 - i) * DAY).toISOString().slice(0, 10));
};

const share = (n: number, of: number): number | null => (of > 0 ? n / of : null);

const median = (sorted: readonly number[]): number => {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const ACTIVITY_LABEL: Readonly<Record<ActivityKey, string>> = {
  h24: 'Last 24 hours',
  d7: '2–7 days ago',
  d30: '8–30 days ago',
  older: 'Over 30 days ago',
  none: 'No activity recorded',
};

function activityKey(user: AccountUser, now: number): ActivityKey {
  if (user.lastActiveAt === null) return 'none';
  const age = now - user.lastActiveAt;
  if (age < DAY) return 'h24';
  if (age < 7 * DAY) return 'd7';
  if (age < 30 * DAY) return 'd30';
  return 'older';
}

function buildKeys(users: readonly AccountUser[], input: UserReportInput): KeySection | null {
  if (!input.keys) return null;
  const present = new Set(users.map((u) => u.id));
  const holders = users.filter((u) => (input.keys?.get(u.id)?.length ?? 0) > 0);
  const byProvider = new Map<string, number>();
  for (const u of holders) for (const p of new Set(input.keys.get(u.id))) byProvider.set(p, (byProvider.get(p) ?? 0) + 1);
  const use = input.aiUse;
  const used = use ? [...use].filter(([id]) => present.has(id)) : null;
  return {
    withKey: holders.length,
    withoutKey: users.length - holders.length,
    multipleKeys: holders.filter((u) => (input.keys?.get(u.id)?.length ?? 0) > 1).length,
    providers: [...byProvider].map(([provider, n]) => ({ provider, users: n })).sort((a, b) => a.provider.localeCompare(b.provider)),
    aiCalls7d: used ? used.reduce((s, [, v]) => s + v.calls, 0) : null,
    aiTokens7d: used ? used.reduce((s, [, v]) => s + v.tokens, 0) : null,
    keyHoldersUsingAi: use ? holders.filter((u) => (use.get(u.id)?.calls ?? 0) > 0).length : null,
  };
}

function buildAdoption(users: readonly AccountUser[], input: UserReportInput): AdoptionRow[] {
  return FEATURES.map((feature) => {
    const map = input.counts[feature];
    const none = { feature, label: FEATURE_LABEL[feature], users: null, share: null, median: null, max: null };
    if (!map) return none;
    const values = users.map((u) => map.get(u.id) ?? 0).filter((n) => n > 0).sort((a, b) => a - b);
    if (values.length === 0) return { ...none, users: 0, share: share(0, users.length) };
    return { ...none, users: values.length, share: share(values.length, users.length), median: median(values), max: values[values.length - 1] };
  });
}

const adopters = (users: readonly AccountUser[], map: ReadonlyMap<string, number> | undefined): number | null =>
  map ? users.filter((u) => (map.get(u.id) ?? 0) > 0).length : null;

function buildMilestones(users: readonly AccountUser[], input: UserReportInput, keys: KeySection | null): Milestone[] {
  const total = users.length;
  const row = (key: Milestone['key'], label: string, n: number | null): Milestone => ({ key, label, users: n, share: n === null ? null : share(n, total) });
  return [
    row('signedUp', 'Signed up', total),
    row('key', 'Added an AI key', keys ? keys.withKey : null),
    row('holding', 'Added a holding', adopters(users, input.counts.holdings)),
    row('alert', 'Set an alert', adopters(users, input.counts.alerts)),
    row('mitra', 'Asked Mitra a question', adopters(users, input.counts.mitra)),
    row('returned', 'Came back after the first day', users.filter((u) => u.lastActiveAt !== null && u.lastActiveAt - u.createdAt > DAY).length),
  ];
}

function personRow(user: AccountUser, input: UserReportInput): PersonRow {
  const providers = input.keys ? [...new Set(input.keys.get(user.id) ?? [])].sort() : [];
  const lifecycle = input.lifecycle?.get(user.id);
  const counts = Object.fromEntries(FEATURES.map((f) => [f, input.counts[f] ? (input.counts[f]?.get(user.id) ?? 0) : null])) as Record<Feature, number | null>;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    joinedAt: new Date(user.createdAt).toISOString(),
    lastActiveAt: user.lastActiveAt === null ? null : new Date(user.lastActiveAt).toISOString(),
    status: lifecycle ?? (user.banned ? 'banned' : 'active'),
    hasKey: input.keys ? providers.length > 0 : null,
    providers,
    aiCalls7d: input.aiUse ? (input.aiUse.get(user.id)?.calls ?? 0) : null,
    counts,
  };
}

export function buildUserReport(input: UserReportInput): UserReport {
  const { users } = input;
  const now = input.now.getTime();
  const days = daysEndingAt(istDay(now), SIGNUP_DAYS);
  const perDay = new Map(days.map((d) => [d, 0]));
  for (const u of users) {
    const day = istDay(u.createdAt);
    if (perDay.has(day)) perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }
  const signups = days.map((day) => ({ day, count: perDay.get(day) ?? 0 }));
  const lastDays = (n: number) => signups.slice(-n).reduce((s, d) => s + d.count, 0);

  const bands = new Map<ActivityKey, number>();
  for (const u of users) bands.set(activityKey(u, now), (bands.get(activityKey(u, now)) ?? 0) + 1);
  const band = (k: ActivityKey) => bands.get(k) ?? 0;
  const keys = buildKeys(users, input);

  return {
    asOf: input.now.toISOString(),
    truncated: input.totalUsers > users.length,
    headline: {
      total: input.totalUsers,
      joinedToday: lastDays(1),
      joined7d: lastDays(7),
      joined30d: lastDays(30),
      active24h: band('h24'),
      active7d: band('h24') + band('d7'),
      active30d: band('h24') + band('d7') + band('d30'),
      withKey: keys ? keys.withKey : null,
    },
    signups,
    activity: (['h24', 'd7', 'd30', 'older', 'none'] as const).map((key) => ({ key, label: ACTIVITY_LABEL[key], count: band(key) })),
    keys,
    adoption: buildAdoption(users, input),
    milestones: buildMilestones(users, input, keys),
    preferences: input.settings,
    accounts: input.lifecycle
      ? {
          deactivated: users.filter((u) => input.lifecycle?.get(u.id) === 'deactivated').length,
          pendingDeletion: users.filter((u) => input.lifecycle?.get(u.id) === 'pending_deletion').length,
        }
      : { deactivated: null, pendingDeletion: null },
    people: [...users].sort((a, b) => b.createdAt - a.createdAt).map((u) => personRow(u, input)),
  };
}
