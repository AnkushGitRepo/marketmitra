import type { Db } from 'mongodb';

// Erasing a user's data (#535, ADR 0097). One registry says which MongoDB collections hold per-user documents (every
// one is keyed by `userId`) and which do not. A test scans the source for collection names and fails when a new one
// is in neither list, so a future feature cannot quietly leave personal data behind after an account is deleted.

/** Per-user collections that no code opens any more. Stored documents must still be erased. */
export const RETIRED_COLLECTIONS: readonly string[] = [
  'agentRuns', // multi-agent runs, removed in #777 (ADR 0122)
];

/** Collections whose documents belong to a user and are removed with `deleteMany({ userId })`. */
export const ERASABLE_COLLECTIONS: readonly string[] = [
  ...RETIRED_COLLECTIONS,
  // Portfolio and money
  'holdings',
  'holdingPurchaseDates',
  'holdingLots',
  'bookedGains',
  'cashEntries',
  'bullionEntries',
  'whatIfScenarios',
  'convictionEntries',
  'tradeJournal',
  // Watching and alerting
  'alerts',
  'userWishlists',
  'notifications',
  'stockAnalysts',
  'analystJournal',
  'analystUsage',
  // What each analyst remembers and a log of what it did (#612, ADR 0113); the activity rows also expire by themselves
  'analystMemory',
  'analystActivity',
  'analystDispatches',
  'analystRemovals',
  'chart_overlay_runs',
  // Notes, research and generated text
  'userNotes',
  'chunks',
  'insights',
  // Mitra chat and what it learned
  'mitraConversations',
  'mitraMessages',
  'mitraChatMigrations',
  'mitraMemories',
  'mitraExperience',
  'mitraReflectionUsage',
  'mitraFeedback',
  'mitraTurnLedger',
  'mitraActions',
  'chatMessages',
  'agentSkills',
  // Advisor
  'advisor_policies',
  'advisor_memos',
  'advisor_journal',
  'advisor_behaviour',
  'advisor_acknowledgements',
  // Settings, keys and access
  'userSettings',
  'userPreferences',
  'userAiKeys',
  'apiTokens',
  'welcomeEmails',
  // Who was mailed which optional email (#648, ADR 0115); keyed by userId
  'mailingLog',
  // Usage counters (the operator's rows carry userId 'operator' and are never matched by a user's erase)
  'costDaily',
  // The user's daily count of web-search service calls (#607, ADR 0111); the rows also expire by themselves after 3 days
  'web_provider_user_usage',
];

/** Collections that hold no per-user documents, each with the reason it is left alone. */
export const NOT_PER_USER_COLLECTIONS: Readonly<Record<string, string>> = {
  costControls: 'One document of deployment-wide kill switches, limits and token rates.',
  systemEvents: 'Operational event log (30-day TTL); lines carry counts and source names, never user content.',
  systemUptimeDays: 'Public uptime history for the whole deployment, not tied to any user.',
  web_provider_state: 'Which web-search services are resting and the credits used this month, for the whole deployment (45-day TTL on the counters); holds no user id.',
  accountLifecycle: 'The record of a deactivation or pending deletion. It must outlive the data erase so a failed sign-in deletion can be retried; the account service removes it last.',
};

/** GridFS buckets whose `.files` documents carry `metadata.userId`; the bytes live in `<bucket>.chunks`. */
export const GRIDFS_BUCKETS: readonly string[] = ['mitraFiles'];

/** Removes one user's files from a GridFS bucket (chunks first, so a retry still finds the records). */
async function eraseGridFsBucket(db: Pick<Db, 'collection'>, bucket: string, userId: string): Promise<number> {
  const files = db.collection(`${bucket}.files`);
  const found = await files.find({ 'metadata.userId': userId }, { projection: { _id: 1 } }).toArray();
  if (found.length === 0) return 0;
  const ids = found.map((d) => d._id);
  await db.collection(`${bucket}.chunks`).deleteMany({ files_id: { $in: ids } });
  return (await files.deleteMany({ _id: { $in: ids } })).deletedCount ?? 0;
}

export interface ErasureReport {
  /** Documents removed per collection. */
  readonly collections: Readonly<Record<string, number>>;
  readonly total: number;
}

/** Some collections could not be cleared. The ones that could were; running it again finishes the rest. */
export class ErasureIncompleteError extends Error {
  constructor(readonly failed: readonly string[]) {
    super(`Could not erase: ${failed.join(', ')}`);
    this.name = 'ErasureIncompleteError';
  }
}

/**
 * Removes every document the user owns. Every collection is attempted even if one fails, and a failure is reported
 * by name so the caller can stop (not delete the sign-in) and retry. Safe to run twice.
 */
export async function eraseUserData(db: Pick<Db, 'collection'>, userId: string): Promise<ErasureReport> {
  if (typeof userId !== 'string' || userId.trim() === '') throw new Error('A user id is required to erase data.');

  const targets: Array<{ name: string; run: () => Promise<number> }> = [
    ...ERASABLE_COLLECTIONS.map((name) => ({ name, run: async () => (await db.collection(name).deleteMany({ userId })).deletedCount ?? 0 })),
    ...GRIDFS_BUCKETS.map((bucket) => ({ name: `${bucket}.files`, run: () => eraseGridFsBucket(db, bucket, userId) })),
  ];
  const results = await Promise.allSettled(targets.map(async (t) => ({ name: t.name, deleted: await t.run() })));

  const collections: Record<string, number> = {};
  const failed: string[] = [];
  results.forEach((result, i) => {
    const name = targets[i]!.name;
    if (result.status === 'fulfilled') collections[name] = result.value.deleted;
    else failed.push(name);
  });
  if (failed.length > 0) throw new ErasureIncompleteError(failed);

  return { collections, total: Object.values(collections).reduce((sum, n) => sum + n, 0) };
}
