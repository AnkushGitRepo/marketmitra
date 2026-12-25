import type { Db } from 'mongodb';
import { MAILING_CATEGORIES, type MailingCategory } from '@/lib/mailings/categories';
import { utcDay } from '@/lib/costs/ledger';
import { buildUserReport, type AccountUser, type Feature, type LifecycleStatus, type SettingsTotals, type UserReport } from './userReport';

// The I/O half of the admin users page (#652, ADR 0116). One read per source and one `$group` per collection, never a query per user,
// and nothing is written. A source that fails becomes null, so its figures show "—" instead of a wrong zero. Key material is never read:
// the legacy key is found by whether its field exists, and only the user id and provider are projected.

const PAGE = 500;
export const MAX_USERS = 5000;
const CACHE_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 3600 * 1000;

const ignore = <T>(promise: Promise<T>): Promise<T | null> => promise.catch(() => null);

async function loadClerkUsers(): Promise<{ users: AccountUser[]; total: number }> {
  const { clerkClient } = await import('@clerk/nextjs/server');
  const client = await clerkClient();
  const users: AccountUser[] = [];
  let total = 0;
  for (let offset = 0; offset < MAX_USERS; offset += PAGE) {
    const page = await client.users.getUserList({ limit: PAGE, offset, orderBy: '-created_at' });
    total = page.totalCount;
    for (const u of page.data) {
      const primary = u.emailAddresses.find((e) => e.id === u.primaryEmailAddressId) ?? u.emailAddresses[0];
      users.push({
        id: u.id,
        name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || null,
        email: primary?.emailAddress ?? null,
        createdAt: u.createdAt,
        lastActiveAt: u.lastActiveAt,
        banned: u.banned,
      });
    }
    if (page.data.length < PAGE) break;
  }
  return { users, total: Math.max(total, users.length) };
}

async function countByUser(db: Db, collection: string, match: Record<string, unknown> = {}): Promise<Map<string, number> | null> {
  const rows = await ignore(
    db.collection(collection).aggregate<{ _id: string; n: number }>([{ $match: match }, { $group: { _id: '$userId', n: { $sum: 1 } } }]).toArray()
  );
  return rows && new Map(rows.map((r) => [r._id, r.n]));
}

const SOURCES: Readonly<Record<Feature, { collection: string; match?: Record<string, unknown> }>> = {
  holdings: { collection: 'holdings' },
  watchlists: { collection: 'userWishlists' },
  alerts: { collection: 'alerts' },
  mitra: { collection: 'mitraMessages', match: { 'message.role': 'user' } },
  notes: { collection: 'userNotes' },
  analysts: { collection: 'stockAnalysts' },
  tokens: { collection: 'apiTokens', match: { revokedAt: null } },
};

async function loadCounts(db: Db): Promise<Partial<Record<Feature, Map<string, number>>>> {
  const entries = await Promise.all(
    (Object.keys(SOURCES) as Feature[]).map(async (f) => [f, await countByUser(db, SOURCES[f].collection, SOURCES[f].match)] as const)
  );
  return Object.fromEntries(entries.filter((e): e is readonly [Feature, Map<string, number>] => e[1] !== null));
}

/** Enabled keys per user from the key vault, plus the older single key still kept on the settings document (it moves lazily). */
async function loadKeys(db: Db): Promise<Map<string, string[]> | null> {
  const [vault, legacy] = await Promise.all([
    ignore(
      db
        .collection('userAiKeys')
        .aggregate<{ _id: string; providers: string[] }>([{ $match: { isEnabled: true } }, { $group: { _id: '$userId', providers: { $push: '$provider' } } }])
        .toArray()
    ),
    ignore(
      db
        .collection('userSettings')
        .find({ aiKeyEnc: { $type: 'string', $ne: '' } }, { projection: { _id: 0, userId: 1, aiProvider: 1 } })
        .toArray()
    ),
  ]);
  if (!vault || !legacy) return null;
  const keys = new Map(vault.map((r) => [r._id, r.providers]));
  for (const row of legacy) {
    if (!keys.has(row.userId)) keys.set(row.userId, [String(row.aiProvider ?? 'unknown')]);
  }
  return keys;
}

async function loadAiUse(db: Db, now: Date): Promise<Map<string, { calls: number; tokens: number }> | null> {
  const since = utcDay(new Date(now.getTime() - 6 * DAY_MS));
  const rows = await ignore(
    db
      .collection('costDaily')
      .aggregate<{ _id: string; calls: number; tokens: number }>([
        { $match: { metric: 'aiCall', day: { $gte: since }, userId: { $ne: 'operator' } } },
        { $group: { _id: '$userId', calls: { $sum: '$calls' }, tokens: { $sum: { $add: ['$inputTokens', '$outputTokens'] } } } },
      ])
      .toArray()
  );
  return rows && new Map(rows.map((r) => [r._id, { calls: r.calls, tokens: r.tokens }]));
}

/** 1 when the settings document has a non-empty text value in `field` (a saved channel), else 0. The value itself is never returned. */
const isSet = (field: string) => ({
  $cond: [{ $gt: [{ $strLenCP: { $convert: { input: '$' + field, to: 'string', onError: '', onNull: '' } } }, 0] }, 1, 0],
});

async function loadSettings(db: Db): Promise<SettingsTotals | null> {
  const optIn = (c: MailingCategory) => ({ $cond: [{ $eq: ['$mailingPrefs.' + c, true] }, 1, 0] });
  const rows = await ignore(
    db
      .collection('userSettings')
      .aggregate<Record<string, number>>([
        {
          $group: {
            _id: null,
            ...Object.fromEntries(MAILING_CATEGORIES.map((c) => ['optIn_' + c, { $sum: optIn(c) }])),
            alertEmailsOff: { $sum: { $cond: [{ $eq: ['$emailAlertsEnabled', false] }, 1, 0] } },
            slack: { $sum: isSet('slackWebhookEnc') },
            telegram: { $sum: isSet('telegramBotTokenEnc') },
            whatsapp: { $sum: isSet('whatsappWebhookEnc') },
            webhook: { $sum: isSet('customWebhookEnc') },
          },
        },
      ])
      .toArray()
  );
  if (!rows) return null;
  const r = rows[0] ?? {};
  return {
    optIns: Object.fromEntries(MAILING_CATEGORIES.map((c) => [c, r['optIn_' + c] ?? 0])) as Record<MailingCategory, number>,
    alertEmailsOff: r.alertEmailsOff ?? 0,
    channels: { slack: r.slack ?? 0, telegram: r.telegram ?? 0, whatsapp: r.whatsapp ?? 0, webhook: r.webhook ?? 0 },
  };
}

async function loadLifecycle(db: Db): Promise<Map<string, LifecycleStatus> | null> {
  // The user id is the document's _id (lifecycleStore.ts); there is no userId field.
  const rows = await ignore(db.collection('accountLifecycle').find({}, { projection: { _id: 1, status: 1 } }).toArray());
  return rows && lifecycleByUser(rows);
}

/** Maps lifecycle documents (keyed by _id = user id) to a status per user. */
export function lifecycleByUser(rows: readonly { _id: unknown; status?: unknown }[]): Map<string, LifecycleStatus> {
  return new Map(rows.map((r) => [String(r._id), r.status as LifecycleStatus]));
}

export async function computeUserReport(now: Date = new Date()): Promise<UserReport> {
  const { getDb } = await import('@/lib/mongodb');
  const db = await getDb();
  const [clerk, counts, keys, aiUse, settings, lifecycle] = await Promise.all([
    loadClerkUsers(),
    loadCounts(db),
    loadKeys(db),
    loadAiUse(db, now),
    loadSettings(db),
    loadLifecycle(db),
  ]);
  return buildUserReport({ users: clerk.users, totalUsers: clerk.total, counts, keys, aiUse, settings, lifecycle, now });
}

let cached: { at: number; report: UserReport } | null = null;

/** The report, from a five-minute in-memory cache unless `refresh` is set (Clerk has rate limits and the page does not need to be live). */
export async function loadUserReport(options: { refresh?: boolean; now?: Date } = {}): Promise<UserReport> {
  const now = options.now ?? new Date();
  if (!options.refresh && cached && now.getTime() - cached.at < CACHE_MS) return cached.report;
  const report = await computeUserReport(now);
  cached = { at: now.getTime(), report };
  return report;
}
