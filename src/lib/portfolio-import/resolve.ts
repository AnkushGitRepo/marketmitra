import { mergeBySymbol } from './merge';
import type { HoldingSnapshot, ProposedChange } from './types';

export interface HeldPosition {
  id: string;
  symbol: string;
  quantity: number;
  avgPrice: number;
}

/**
 * The preview row for the stock the user picked. The server only worked out "new or update" for its own match, so a
 * hand-picked symbol is checked against the holdings here. Null means it cannot be told yet (holdings not loaded).
 */
export function resolveChange(change: ProposedChange, symbol: string | null, holdings: readonly HeldPosition[] | null): ProposedChange | null {
  if (symbol === change.matchedSymbol) return change;
  if (!holdings) return null;
  const held = holdings.find((h) => h.symbol === symbol);
  return {
    ...change,
    action: held ? 'update' : 'create',
    existingHoldingId: held?.id ?? null,
    before: held ? { quantity: held.quantity, avgPrice: held.avgPrice } : null,
  };
}

export interface SavedHolding {
  after: HoldingSnapshot;
  /** How many picked rows were added together to make it. */
  rows: number;
}

/** What confirm will save for each picked stock, merged the same way the route does it. */
export function savedBySymbol(picked: ReadonlyArray<{ symbol: string; after: HoldingSnapshot }>): Map<string, SavedHolding> {
  const merged = mergeBySymbol(picked, (p) => p.symbol, (p) => p.after, (p, after) => ({ ...p, after }));
  return new Map(merged.map((m) => [m.symbol, { after: m.after, rows: picked.filter((p) => p.symbol === m.symbol).length }]));
}
