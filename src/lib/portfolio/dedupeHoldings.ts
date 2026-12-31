// What the one-off duplicate-holdings cleanup (#677, scripts/dedupe-holdings.mjs) does to each group of rows for one
// user and symbol. Pure: no database here.

import { mergeBySymbol } from '@/lib/portfolio-import/merge';
import { byDate, checkLots, type PurchaseLot } from '@/lib/tax/lots';

const MAX_AMOUNT = 1e12;

export interface DuplicateRow {
  readonly id: string;
  readonly userId: string;
  readonly symbol: string;
  readonly quantity: number;
  readonly avgPrice: number;
  readonly createdAt: Date;
  readonly lots: readonly PurchaseLot[];
  readonly purchaseDate: string | null;
}

/** What to do with rows that are exactly alike: add them up, or treat the extra ones as a double submit. */
export type IdenticalChoice = 'sum' | 'keep-one';

export type GroupPlan =
  | {
      readonly kind: 'merge';
      readonly keeperId: string;
      readonly removeIds: readonly string[];
      readonly symbol: string;
      readonly quantity: number;
      readonly avgPrice: number;
      readonly lots: readonly PurchaseLot[];
      readonly purchaseDate: string | null;
    }
  | { readonly kind: 'skip'; readonly reason: 'identical_rows' | 'bad_amounts' | 'lots_unclear' };

export const symbolKey = (symbol: unknown): string => String(symbol ?? '').trim().toUpperCase();

/** Every user and symbol held more than once, oldest row first. */
export function duplicateGroups<T extends DuplicateRow>(rows: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.userId, symbolKey(row.symbol)]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => [...g].sort((a, b) => Number(a.createdAt) - Number(b.createdAt) || a.id.localeCompare(b.id)));
}


const usable = (n: number): boolean => Number.isFinite(n) && n > 0 && n <= MAX_AMOUNT;

/** A row's purchases as far as they are known: its saved lots, else its one dated purchase, else nothing. */
function purchasesOf(row: DuplicateRow): readonly PurchaseLot[] {
  if (row.lots.length > 0) return row.lots;
  return row.purchaseDate ? [{ quantity: row.quantity, price: row.avgPrice, purchaseDate: row.purchaseDate }] : [];
}

/** Same quantity and price, and no two were given different purchases (which would make them two purchases). */
export const isIdentical = (rows: readonly DuplicateRow[]): boolean =>
  rows.every((r) => r.quantity === rows[0]!.quantity && r.avgPrice === rows[0]!.avgPrice) &&
  new Set(rows.map(purchasesOf).filter((p) => p.length > 0).map((p) => JSON.stringify(byDate(p)))).size <= 1;

const fullyKnown = (row: DuplicateRow): boolean => checkLots(row, purchasesOf(row)) === 'ok';

export function planGroup(rows: readonly DuplicateRow[], identical?: IdenticalChoice): GroupPlan {
  if (!rows.every((r) => usable(r.quantity) && usable(r.avgPrice))) return { kind: 'skip', reason: 'bad_amounts' };
  const [keeper, ...others] = rows as [DuplicateRow, ...DuplicateRow[]];
  const base = { kind: 'merge', keeperId: keeper.id, removeIds: others.map((r) => r.id), symbol: symbolKey(keeper.symbol) } as const;

  if (isIdentical(rows)) {
    if (!identical) return { kind: 'skip', reason: 'identical_rows' };
    if (identical === 'keep-one') {
      const lots = rows.find((r) => r.lots.length > 0)?.lots ?? [];
      const purchaseDate = rows.find((r) => r.purchaseDate)?.purchaseDate ?? null;
      return { ...base, quantity: keeper.quantity, avgPrice: keeper.avgPrice, lots, purchaseDate };
    }
  }

  const { quantity, avgPrice } = mergeBySymbol(rows, () => base.symbol, (r) => r, (r, amounts) => ({ ...r, ...amounts }))[0]!;
  if (!usable(quantity)) return { kind: 'skip', reason: 'bad_amounts' };

  const noLots = rows.every((r) => r.lots.length === 0);
  if (noLots && rows.every((r) => r.purchaseDate === keeper.purchaseDate)) {
    return { ...base, quantity, avgPrice, lots: [], purchaseDate: keeper.purchaseDate };
  }
  // Different or partly known dates: one date on the merged holding would claim it for shares it is not about.
  const lots = byDate(rows.flatMap(purchasesOf));
  if (!rows.every(fullyKnown) && checkLots({ quantity, avgPrice }, lots) === 'ok') return { kind: 'skip', reason: 'lots_unclear' };
  return { ...base, quantity, avgPrice, lots, purchaseDate: null };
}
