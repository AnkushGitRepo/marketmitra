// The one list of per-user data (#739, ADR 0123). Account erasure removes every collection here; the data export reads
// every one marked `exported`. A new collection cannot be added without saying which, and a test scans the source so
// it cannot be left off. Pure data with no imports, so it is safe to load anywhere.

export type UserDataEntry = (
  | {
      readonly disposition: 'exported';
      /** Top-level field of the export document. */
      readonly field: string;
    }
  | {
      /** `secret`: credentials. `derived`: rebuilt from other exported data. `operational`: our bookkeeping. */
      readonly disposition: 'secret' | 'derived' | 'operational';
      readonly reason: string;
    }
) & {
  /** No code opens this collection any more; old documents are still erased and exported. */
  readonly retired?: boolean;
};

const exported = <F extends string>(field: F) => ({ disposition: 'exported', field }) as const;

/** Keyed by MongoDB collection; every document is owned through `userId`. */
export const USER_DATA = {
  // Portfolio and money
  holdings: exported('holdings'),
  holdingPurchaseDates: exported('purchaseDates'),
  holdingLots: exported('purchaseLots'),
  bookedGains: exported('bookedGains'),
  cashEntries: exported('cash'),
  bullionEntries: exported('bullion'),
  whatIfScenarios: exported('scenarios'),
  convictionEntries: exported('conviction'),
  tradeJournal: exported('tradeJournal'),
  // Watching and alerting
  alerts: exported('alerts'),
  alertCoverLocks: { disposition: 'operational', reason: 'Short-lived lock that stops two requests adding the same default alerts.' },
  userWishlists: exported('wishlists'),
  notifications: exported('notifications'),
  stockAnalysts: exported('analysts'),
  analystJournal: exported('analystJournal'),
  analystUsage: exported('analystUsage'),
  // What each analyst remembers and a log of what it did (#612, ADR 0113); the activity rows also expire by themselves
  analystMemory: exported('analystMemory'),
  analystActivity: exported('analystActivity'),
  analystDispatches: exported('analystDispatches'),
  analystRemovals: { disposition: 'operational', reason: 'Markers that stop a removed analyst being recreated automatically.' },
  // The multi-agent runs, removed in #777 (ADR 0122): nothing writes them now, but stored ones are still the user's
  agentRuns: { ...exported('agentRuns'), retired: true },
  chart_overlay_runs: exported('chartOverlays'),
  // Notes, research and generated text
  userNotes: exported('notes'),
  chunks: { disposition: 'derived', reason: 'Search index (text windows and embeddings) built from notes, holdings and chat, which are exported.' },
  insights: exported('insights'),
  // Mitra chat and what it learned
  mitraConversations: exported('conversations'),
  mitraMessages: exported('conversations'),
  mitraChatMigrations: { disposition: 'operational', reason: 'A marker that old widget chat was already carried into conversations.' },
  mitraMemories: exported('memories'),
  mitraExperience: exported('experience'),
  mitraReflectionUsage: { disposition: 'operational', reason: 'Short-lived daily counter that caps background reflections.' },
  mitraFeedback: exported('feedback'),
  mitraTurnLedger: exported('turnLedger'),
  mitraActions: exported('mitraActions'),
  chatMessages: exported('chatMessages'),
  agentSkills: exported('skills'),
  // Advisor
  advisor_policies: exported('advisorPolicies'),
  advisor_memos: exported('advisorMemos'),
  advisor_journal: exported('advisorJournal'),
  advisor_behaviour: exported('advisorBehaviour'),
  advisor_acknowledgements: exported('advisorAcknowledgements'),
  // Settings, keys and access
  userSettings: exported('settings'),
  userPreferences: exported('preferences'),
  userAiKeys: { disposition: 'secret', reason: 'The stored AI provider credentials.' },
  apiTokens: exported('programmaticAccess'),
  welcomeEmails: exported('welcomeEmail'),
  // Who was mailed which optional email (#648, ADR 0115); keyed by userId
  mailingLog: exported('mailings'),
  // Usage counters (the operator's rows carry userId 'operator' and are never matched by a user's erase)
  costDaily: exported('usage'),
  // The user's daily count of web-search service calls (#607, ADR 0111); the rows also expire by themselves after 3 days
  web_provider_user_usage: { disposition: 'operational', reason: 'Daily web-search quota counter that expires after 3 days.' },
} as const satisfies Record<string, UserDataEntry>;

/** GridFS buckets whose `.files` documents carry `metadata.userId`; the bytes live in `<bucket>.chunks`. */
export const GRIDFS_USER_DATA = {
  mitraFiles: exported('files'),
} as const satisfies Record<string, UserDataEntry>;

export type ExportedCollection = {
  [K in keyof typeof USER_DATA]: (typeof USER_DATA)[K]['disposition'] extends 'exported' ? K : never;
}[keyof typeof USER_DATA];
