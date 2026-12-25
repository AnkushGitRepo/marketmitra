import type { ProposedChange } from './types';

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
