// What one holding is worth, what it cost and the difference (#679). Every screen, alert and AI context uses these, so
// they cannot drift apart. Pure.

interface Priced {
  readonly quantity: number;
  /** Live price per share; null or missing when there is none. */
  readonly ltp?: number | null;
}

interface Bought {
  readonly quantity: number;
  readonly avgPrice: number;
}

/** Null without a live price: a value is never made up. */
export const holdingValue = (h: Priced): number | null => (h.ltp === null || h.ltp === undefined ? null : h.quantity * h.ltp);

export const holdingCost = (h: Bought): number => h.quantity * h.avgPrice;

/** Unrealised profit or loss on cost; null without a live price. */
export const holdingPl = (h: Priced & Bought): number | null => {
  const value = holdingValue(h);
  return value === null ? null : value - holdingCost(h);
};
