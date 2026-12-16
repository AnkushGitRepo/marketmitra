// Shapes the "export my data" download (ADR 0038). Pure: the route gathers the lists,
// this strips internal identifiers and wraps them in a versioned document.
// Deliberately NOT included: API keys, notification channel secrets, attachment bytes
// (conversations keep only the file references).

const INTERNAL_KEYS = new Set(['userId']);

/** Deep copy without internal identifiers; Dates become ISO strings, ObjectId-like values become strings. */
export function stripInternal(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripInternal);
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.toHexString === 'function') return String(obj);
    return Object.fromEntries(
      Object.entries(obj)
        .filter(([k]) => !INTERNAL_KEYS.has(k))
        .map(([k, v]) => [k, stripInternal(v)])
    );
  }
  return value;
}

export interface ExportParts {
  readonly holdings: readonly unknown[];
  readonly notes: readonly unknown[];
  /** What Mitra remembers about the user (ADR 0083). */
  readonly memories: readonly unknown[];
  /** Learned workflow/tool/format habits (ADR 0090). */
  readonly experience: readonly unknown[];
  readonly alerts: readonly unknown[];
  readonly wishlists: readonly unknown[];
  /** Decision and trade journal snapshots (#412). */
  readonly tradeJournal: readonly unknown[];
  /** Cash and liquid funds kept outside the holdings (#413). */
  readonly cash: readonly unknown[];
  readonly bullion: readonly unknown[];
  /** Purchase dates the user gave their holdings: holding id to YYYY-MM-DD (#414). */
  readonly purchaseDates: Readonly<Record<string, string>>;
  /** Booked capital gains the user typed in, per financial year (#421). */
  readonly bookedGains: readonly unknown[];
  /** Saved what-if scenarios (#421). */
  readonly scenarios: readonly unknown[];
  /** Purchase lots the user entered: holding id to lots (#414). */
  readonly purchaseLots: Readonly<Record<string, unknown>>;
  /** Conviction board entries (#411). */
  readonly conviction: readonly unknown[];
  readonly conversations: ReadonlyArray<{ readonly conversation: unknown; readonly messages: readonly unknown[] }>;
  readonly preferences: unknown;
}

export const EXPORT_VERSION = 1;

export function buildExportDocument(parts: ExportParts, now: Date) {
  return {
    app: 'MarketMitra',
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    note: 'Your data only. API keys and notification secrets are never exported, and chat attachments are listed by reference, not included.',
    holdings: stripInternal(parts.holdings),
    notes: stripInternal(parts.notes),
    memories: stripInternal(parts.memories),
    experience: stripInternal(parts.experience),
    alerts: stripInternal(parts.alerts),
    wishlists: stripInternal(parts.wishlists),
    tradeJournal: stripInternal(parts.tradeJournal),
    cash: stripInternal(parts.cash),
    bullion: stripInternal(parts.bullion),
    purchaseDates: stripInternal(parts.purchaseDates),
    bookedGains: stripInternal(parts.bookedGains),
    scenarios: stripInternal(parts.scenarios),
    purchaseLots: stripInternal(parts.purchaseLots),
    conviction: stripInternal(parts.conviction),
    conversations: stripInternal(parts.conversations),
    preferences: stripInternal(parts.preferences),
  };
}

export function exportFilename(now: Date): string {
  return `marketmitra-export-${now.toISOString().slice(0, 10)}.json`;
}
