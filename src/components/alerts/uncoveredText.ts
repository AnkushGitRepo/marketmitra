// The words for holdings with no active alert for a price fall (#1075). Facts only: no advice and no promise of protection.

import type { Coverage, CoverOutcome } from '@/lib/alerts/coverHoldings';

export function headline(count: number): string {
  return count === 1 ? '1 holding has no alert for a price fall' : `${count} holdings have no alert for a price fall`;
}

const noHistory = (symbols: readonly string[]) => `there is no daily price history for ${symbols.length === 1 ? 'it' : 'them'}`;

export function explanation({ symbols, roomFor, trailOnly, trailPct, drawdownPct, windowSessions }: Coverage): string {
  const whom = roomFor < symbols.length ? `each of the first ${roomFor} ${roomFor === 1 ? 'holding' : 'holdings'}` : 'each';
  const trailing = `the price is ${trailPct}% or more below the highest price seen since the alert started watching.`;
  const drawdown = `the price is ${drawdownPct}% or more below its close ${windowSessions} trading sessions earlier.`;
  const again = 'notify you again after the price has moved back above that line, at least 4 hours apart.';
  const only = 'An alert only sends a message; it does not sell anything.';
  if (trailOnly.length === roomFor) {
    return (
      `The button adds one alert for ${whom}. It notifies you when ${trailing} A second kind, which compares with ` +
      `earlier closes, is left out because ${noHistory(trailOnly)}. The alert can ${again} ${only}`
    );
  }
  const exception =
    trailOnly.length > 0
      ? ` ${trailOnly.join(', ')} ${trailOnly.length === 1 ? 'gets' : 'get'} only the first of these: ${noHistory(trailOnly)}, so the second could never notify you.`
      : '';
  return `The button adds two alerts for ${whom}. One notifies you when ${trailing} The other notifies you when ${drawdown}${exception} Each can ${again} ${only}`;
}

export function buttonLabel({ alertsToAdd }: Coverage): string {
  return `Add ${alertsToAdd} ${alertsToAdd === 1 ? 'alert' : 'alerts'}`;
}

export function limitNote({ symbols, roomFor, maxAlerts }: Coverage): string | null {
  if (symbols.length <= roomFor) return null;
  if (roomFor === 0) return `You can keep up to ${maxAlerts} alerts and there is no room for more. Delete some you no longer need first.`;
  return `You can keep up to ${maxAlerts} alerts, so there is no room for the rest.`;
}

export function unpriceableNote(symbols: readonly string[]): string | null {
  if (symbols.length === 0) return null;
  return `No price is available for ${symbols.join(', ')}, so no alert can be added for ${symbols.length === 1 ? 'it' : 'them'}.`;
}

export function uncheckableNote(symbols: readonly string[]): string | null {
  if (symbols.length === 0) return null;
  const one = symbols.length === 1;
  return `The drawdown ${one ? 'watch' : 'watches'} on ${symbols.join(', ')} cannot be checked, so ${one ? 'it' : 'they'} will not notify you: ${noHistory(symbols)}. ${one ? 'It has' : 'They have'} not been changed or removed.`;
}

export function resultLines(
  { added, trailOnly, partial, failed, overLimit, unpriceable }: CoverOutcome,
  onAlertsPage: boolean
): string[] {
  const line = (symbols: readonly string[], text: (list: string) => string) => (symbols.length > 0 ? text(symbols.join(', ')) : null);
  const where = onAlertsPage ? 'with New alert' : 'with New alert on the Alerts page';
  const lines = [
    line(added, (s) => `Added 2 alerts each for ${s}.`),
    line(trailOnly, (s) => `Added 1 alert each for ${s}, which ${trailOnly.length === 1 ? 'has' : 'have'} no daily price history.`),
    line(partial, (s) => `Only one of the two alerts could be added for ${s}. You can add another ${where}.`),
    line(failed, (s) => `Nothing was added for ${s} because something went wrong. Try again.`),
    line(overLimit, (s) => `Nothing was added for ${s}: you have reached the limit on alerts.`),
    unpriceableNote(unpriceable),
  ].filter((l): l is string => l !== null);
  return lines.length > 0 ? lines : ['Nothing was added. Those holdings already have an alert for a price fall.'];
}

/** Whether the report of the last press still agrees with what the card now lists. */
export function stillMatches({ added, trailOnly, partial, failed, overLimit }: CoverOutcome, { symbols }: Coverage): boolean {
  const listed = new Set(symbols);
  return ![...added, ...trailOnly, ...partial].some((s) => listed.has(s)) && [...failed, ...overLimit].every((s) => listed.has(s));
}
