import type { ChangelogRelease } from '@/lib/release/changelogView';

// The "what's new" email for one release, built from its changelog entries (ADR 0115). Pure: the clock is passed in.

const WINDOW_DAYS = 14;
const MAX_ITEMS = 5;
const MAX_TITLE = 80;
const MAX_BODY = 220;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface WhatsNewContent {
  readonly month: string;
  readonly title: string;
  readonly featureTitle: string;
  readonly featureBody: string;
  readonly items: readonly { readonly title: string; readonly body: string }[];
}

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`);

const hasEntries = (r: ChangelogRelease): boolean => r.sections.some((s) => s.items.length > 0);

/** The newest published release, only while it is still news (within two weeks) and has something in it. */
export function latestAnnounceable(releases: readonly ChangelogRelease[], now: Date): ChangelogRelease | null {
  const latest = releases.find((r) => !r.isUnreleased && !r.yanked && r.date !== null);
  if (!latest || !hasEntries(latest)) return null;
  const age = now.getTime() - new Date(`${latest.date}T00:00:00Z`).getTime();
  return Number.isFinite(age) && age <= WINDOW_DAYS * DAY_MS ? latest : null;
}

export function whatsNewFromRelease(release: ChangelogRelease): WhatsNewContent {
  const flat = release.sections.flatMap((s) => s.items.map((item) => ({ kind: s.category, text: item.plainText })));
  const lead = flat.find((e) => e.kind === 'Added') ?? flat[0];
  const rest = flat.filter((e) => e !== lead).slice(0, MAX_ITEMS);
  const month = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${release.date}T00:00:00Z`));
  return {
    month,
    title: `What’s new in MarketMitra ${release.version}`,
    featureTitle: clip(lead.text.split(/(?<=[.!?])\s/)[0] ?? lead.text, MAX_TITLE),
    featureBody: clip(lead.text, MAX_BODY * 2),
    items: rest.map((e) => ({ title: e.kind, body: clip(e.text, MAX_BODY) })),
  };
}
