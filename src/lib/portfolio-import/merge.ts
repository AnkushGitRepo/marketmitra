import type { HoldingSnapshot } from './types';

// One holding per symbol (#677): two rows for one stock are two parts of the same position, so they are added together
// (quantities summed, price weighted by quantity). Saving them one after the other would keep only the last.

const combine = (a: HoldingSnapshot, b: HoldingSnapshot): HoldingSnapshot => {
  const quantity = a.quantity + b.quantity;
  return { quantity, avgPrice: (a.quantity * a.avgPrice + b.quantity * b.avgPrice) / quantity };
};

/** Merges rows that share a symbol, keeping the first row's place. Rows without a symbol are left as they are. */
export function mergeBySymbol<T>(
  rows: readonly T[],
  symbolOf: (row: T) => string | null,
  amountsOf: (row: T) => HoldingSnapshot,
  withAmounts: (row: T, amounts: HoldingSnapshot) => T
): T[] {
  const merged: T[] = [];
  const position = new Map<string, number>();
  for (const row of rows) {
    const symbol = symbolOf(row);
    const at = symbol === null ? undefined : position.get(symbol);
    if (at === undefined) {
      if (symbol !== null) position.set(symbol, merged.length);
      merged.push(row);
    } else {
      merged[at] = withAmounts(merged[at]!, combine(amountsOf(merged[at]!), amountsOf(row)));
    }
  }
  return merged;
}
