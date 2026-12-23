// The emails a user can choose to get besides alerts and the morning brief (ADR 0115). All off until the user turns them on.

export const MAILING_CATEGORIES = ['digest', 'mitra_summary', 'whats_new', 'promo'] as const;
export type MailingCategory = (typeof MAILING_CATEGORIES)[number];
export type MailingPrefs = Readonly<Record<MailingCategory, boolean>>;

export const MAILING_INFO: Readonly<Record<MailingCategory, { readonly label: string; readonly description: string; readonly available: boolean }>> = {
  digest: { label: 'Daily market digest', description: 'The indices, the biggest NIFTY 50 gainers and losers, and open IPOs, once each weekday morning.', available: false },
  mitra_summary: { label: 'Weekly Mitra summary', description: 'What you asked Mitra, the alerts that fired and the size of your portfolio and watchlist, every Monday.', available: false },
  whats_new: { label: 'What’s new in MarketMitra', description: 'One email for each new release, with what changed.', available: true },
  promo: { label: 'Announcements', description: 'Occasional news about the project, such as a milestone or an open-source update.', available: true },
};

/** The categories a user can switch on today: the ones that have a sender. */
export const AVAILABLE_CATEGORIES: readonly MailingCategory[] = MAILING_CATEGORIES.filter((c) => MAILING_INFO[c].available);

export function isMailingCategory(value: unknown): value is MailingCategory {
  return typeof value === 'string' && (MAILING_CATEGORIES as readonly string[]).includes(value);
}

/** A stored setting read as a full set of switches. Anything missing or not exactly `true` is off. */
export function normalisePrefs(stored: Partial<Record<string, unknown>> | null | undefined): MailingPrefs {
  const get = (c: MailingCategory) => stored?.[c] === true;
  return { digest: get('digest'), mitra_summary: get('mitra_summary'), whats_new: get('whats_new'), promo: get('promo') };
}
