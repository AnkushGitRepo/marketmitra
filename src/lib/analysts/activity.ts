// What the analysts did lately, for the desk's activity stream (#611). Built only from records that exist: journal entries and the time of
// the last check. A check that found nothing says so; nothing here is invented, and no AI is called. Pure; the clock is passed in.

import { kindLabel, withoutSymbol } from './format';
import type { RosterAnalyst } from './desk';
import type { ActivityAction, ActivityEntry } from './types';

export type ActivityKind = ActivityAction | 'event' | 'checked';

export interface ActivityItem {
  kind: ActivityKind;
  symbol: string;
  ts: string;
  /** One plain line, e.g. "Logged a results note: Profit fell 12%". */
  text: string;
}

const MAX_ITEMS = 10;
const WINDOW_MS = 24 * 60 * 60 * 1000;

/** Journal entries of the last 24 hours, plus a "checked, nothing new" line for each active analyst whose last check came after its newest entry. */
export function buildActivity(roster: readonly RosterAnalyst[], now: Date, stored: readonly ActivityEntry[] = []): ActivityItem[] {
  const since = now.getTime() - WINDOW_MS;
  const items: ActivityItem[] = stored.filter((s) => new Date(s.ts).getTime() >= since).map((s) => ({ kind: s.action, symbol: s.symbol, ts: s.ts, text: s.summary }));
  // Analysts with a stored record in the window already say what their check did; the derived line is only for older checks.
  const recorded = new Set(stored.filter((s) => new Date(s.ts).getTime() >= since).map((s) => s.symbol));
  for (const a of roster) {
    for (const e of a.recent) {
      if (new Date(e.ts).getTime() >= since) items.push({ kind: 'event', symbol: a.symbol, ts: e.ts, text: `Logged ${kindLabel(e.kind).toLowerCase()}: ${withoutSymbol(e.title, a.symbol)}` });
    }
    if (recorded.has(a.symbol) || a.status !== 'active' || !a.lastCheckedAt || new Date(a.lastCheckedAt).getTime() < since) continue;
    const newest = a.recent[0]?.ts;
    if (!newest || a.lastCheckedAt > newest) items.push({ kind: 'checked', symbol: a.symbol, ts: a.lastCheckedAt, text: 'Checked the stock: nothing material to log' });
  }
  return items.sort((x, y) => y.ts.localeCompare(x.ts)).slice(0, MAX_ITEMS);
}
