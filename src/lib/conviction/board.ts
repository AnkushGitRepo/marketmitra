// Pure board logic for the conviction board (#411): distance to target and ordering. Prices come in as arguments,
// so nothing here touches the network or the clock.

import type { ConvictionTag, EntryKind, TargetDirection } from './schema';

export interface ConvictionEntry {
  id: string;
  /** Absent means a stock. */
  kind?: EntryKind;
  /** NSE symbol, the scheme code for a fund, or the slug for an IPO. */
  symbol: string;
  /** The fund's or IPO's name; absent for a stock. */
  name?: string | null;
  tag: ConvictionTag;
  waitFor: string | null;
  targetPrice: number | null;
  targetDirection: TargetDirection;
  noteId: string | null;
  maxPe: number | null;
}

export type TargetState = 'reached' | 'near' | 'waiting' | 'no_target' | 'no_price';

export interface BoardRow extends ConvictionEntry {
  price: number | null;
  state: TargetState;
  /** How far the price still has to move to touch the target, in percent of the current price. 0 once reached. */
  distancePct: number | null;
}

/** Within this many percent of the target a row reads as "near". */
export const NEAR_PCT = 5;

const TAG_RANK: Record<ConvictionTag, number> = { high: 0, wait: 1, tracking: 2 };

/** The key an entry's price is looked up by, so a scheme code can never read a stock's price. */
export const entryKey = (e: { kind?: EntryKind; symbol: string }): string =>
  e.kind === 'fund' ? `fund:${e.symbol}` : e.kind === 'ipo' ? `ipo:${e.symbol}` : e.symbol;

/** A symbol or scheme code is stored in capitals and an IPO slug in lower case; keys must be built the same way. */
export const normalizeSymbol = (kind: EntryKind | undefined, symbol: string): string =>
  kind === 'ipo' ? symbol.trim().toLowerCase() : symbol.trim().toUpperCase();

export function targetReached(price: number, target: number, direction: TargetDirection): boolean {
  return direction === 'at_or_below' ? price <= target : price >= target;
}

export function describeTarget(
  price: number | null | undefined,
  target: number | null,
  direction: TargetDirection
): { state: TargetState; distancePct: number | null } {
  if (target === null) return { state: 'no_target', distancePct: null };
  if (price === null || price === undefined || !(price > 0)) return { state: 'no_price', distancePct: null };
  if (targetReached(price, target, direction)) return { state: 'reached', distancePct: 0 };
  const distancePct = (Math.abs(target - price) / price) * 100;
  return { state: distancePct <= NEAR_PCT ? 'near' : 'waiting', distancePct };
}

export type ValuationState = 'reached' | 'waiting' | 'no_pe';

/** Null when no P/E level is set. */
export function describeValuation(pe: number | null | undefined, maxPe: number | null): ValuationState | null {
  if (maxPe === null) return null;
  if (pe === null || pe === undefined) return 'no_pe';
  return pe <= maxPe ? 'reached' : 'waiting';
}

const STATE_RANK: Record<TargetState, number> = { reached: 0, near: 1, waiting: 2, no_price: 3, no_target: 4 };

/** Rows ordered by conviction, then by how close each is to its target; ties keep the input order. */
export function buildBoard(
  entries: readonly ConvictionEntry[],
  prices: Readonly<Record<string, number | undefined>>
): BoardRow[] {
  return entries
    .map((entry, index) => {
      const price = prices[entryKey(entry)] ?? null;
      return { index, row: { ...entry, price, ...describeTarget(price, entry.targetPrice, entry.targetDirection) } };
    })
    .sort(
      (a, b) =>
        TAG_RANK[a.row.tag] - TAG_RANK[b.row.tag] ||
        STATE_RANK[a.row.state] - STATE_RANK[b.row.state] ||
        (a.row.distancePct ?? Infinity) - (b.row.distancePct ?? Infinity) ||
        a.index - b.index
    )
    .map((x) => x.row);
}

/** What the confirmation says goes with an entry: removing it also deletes the alerts it created. */
export function removalMessage(entry: Pick<ConvictionEntry, 'kind' | 'targetPrice' | 'maxPe'>): string {
  if (entry.kind === 'ipo') return 'You will no longer get its date alerts from this board. A linked note is kept.';
  if (entry.targetPrice === null && entry.maxPe === null) return 'A linked note is kept. This cannot be undone.';
  return 'Your levels and the alerts it set are removed. A linked note is kept. This cannot be undone.';
}
