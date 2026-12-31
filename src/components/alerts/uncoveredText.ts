// The words for holdings with no active alert for a price fall (#1075). Facts only: no advice and no promise of protection.

import type { Coverage, CoverOutcome } from '@/lib/alerts/coverHoldings';

export function headline(count: number): string {
  return count === 1 ? '1 holding has no alert for a price fall' : `${count} holdings have no alert for a price fall`;
}

export function explanation({ trailPct, drawdownPct, windowSessions }: Coverage): string {
  return (
    `The button adds two alerts for each. One notifies you when the price is ${trailPct}% or more below the highest price ` +
    `seen since the alert started watching. The other notifies you when the price is ${drawdownPct}% or more below its ` +
    `close ${windowSessions} trading sessions earlier. Each can notify you again after the price has moved back above ` +
    'that line, at least 4 hours apart. An alert only sends a message; it does not sell anything.'
  );
}

const addable = ({ symbols, roomFor }: Coverage) => Math.min(symbols.length, roomFor);

export function buttonLabel(coverage: Coverage): string {
  return `Add ${addable(coverage) * 2} alerts`;
}

export function limitNote(coverage: Coverage): string | null {
  const { symbols, roomFor, maxAlerts } = coverage;
  if (symbols.length <= roomFor) return null;
  if (roomFor === 0) return `You can keep up to ${maxAlerts} alerts and there is no room for more. Delete some you no longer need first.`;
  return `You can keep up to ${maxAlerts} alerts, so only the first ${roomFor} of these will get them.`;
}

export function unpriceableNote(symbols: readonly string[]): string | null {
  if (symbols.length === 0) return null;
  return `No price is available for ${symbols.join(', ')}, so no alert can be added for ${symbols.length === 1 ? 'it' : 'them'}.`;
}

export function resultLines({ added, partial, failed, overLimit, unpriceable }: CoverOutcome): string[] {
  const line = (symbols: readonly string[], text: (list: string) => string) => (symbols.length > 0 ? text(symbols.join(', ')) : null);
  const lines = [
    line(added, (s) => `Added 2 alerts each for ${s}.`),
    line(partial, (s) => `Only one of the two alerts could be added for ${s}. You can add another with New alert on the Alerts page.`),
    line(failed, (s) => `Nothing was added for ${s} because something went wrong. Try again.`),
    line(overLimit, (s) => `Nothing was added for ${s}: you have reached the limit on alerts.`),
    unpriceableNote(unpriceable),
  ].filter((l): l is string => l !== null);
  return lines.length > 0 ? lines : ['Nothing was added. Those holdings already have an alert for a price fall.'];
}
