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

/** What the operator may say about one group: the above, or leave it for now. */
export type GroupChoice = IdenticalChoice | 'skip';

/** Whether all of a group's rows are exactly alike, only some of them, or none. */
export type Likeness = 'identical' | 'partly_identical' | 'different';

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
  | { readonly kind: 'skip'; readonly reason: 'identical_rows' | 'bad_amounts' | 'lots_unclear' | 'repeat_unclear' | 'chosen' };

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

const sameAmounts = (a: DuplicateRow, b: DuplicateRow): boolean => a.quantity === b.quantity && a.avgPrice === b.avgPrice;

/** A row's purchases as one comparable string; empty when none are known. */
const purchaseKey = (row: DuplicateRow): string => (purchasesOf(row).length > 0 ? JSON.stringify(byDate(purchasesOf(row))) : '');

/** Same quantity and price, and not given different purchases (which would make them two purchases). */
const alike = (a: DuplicateRow, b: DuplicateRow): boolean => {
  const [x, y] = [purchaseKey(a), purchaseKey(b)];
  return sameAmounts(a, b) && (x === '' || y === '' || x === y);
};

const distinctPurchases = (rows: readonly DuplicateRow[]): number => new Set(rows.map(purchaseKey).filter(Boolean)).size;

export function likeness(rows: readonly DuplicateRow[]): Likeness {
  if (rows.every((r) => sameAmounts(r, rows[0]!)) && distinctPurchases(rows) <= 1) return 'identical';
  return rows.some((a, i) => rows.slice(i + 1).some((b) => alike(a, b))) ? 'partly_identical' : 'different';
}

/**
 * Each set of alike rows as its oldest row, carrying the lots and date any of them has. Null when a row with no
 * purchase could repeat either of two different ones.
 */
function collapse(rows: readonly DuplicateRow[]): DuplicateRow[] | null {
  const sets: DuplicateRow[][] = [];
  for (const row of rows) {
    const bucket = rows.filter((r) => sameAmounts(r, row));
    const split = distinctPurchases(bucket) > 1;
    if (split && bucket.some((r) => purchaseKey(r) === '')) return null;
    const at = sets.findIndex((set) => sameAmounts(set[0]!, row) && (!split || purchaseKey(set[0]!) === purchaseKey(row)));
    if (at < 0) sets.push([row]);
    else sets[at] = [...sets[at]!, row];
  }
  return sets.map((set) => ({
    ...set[0]!,
    lots: set.find((r) => r.lots.length > 0)?.lots ?? [],
    purchaseDate: set.find((r) => r.purchaseDate)?.purchaseDate ?? null,
  }));
}

const fullyKnown = (row: DuplicateRow): boolean => checkLots(row, purchasesOf(row)) === 'ok';

export function planGroup(rows: readonly DuplicateRow[], choice?: GroupChoice): GroupPlan {
  if (choice === 'skip') return { kind: 'skip', reason: 'chosen' };
  if (!rows.every((r) => usable(r.quantity) && usable(r.avgPrice))) return { kind: 'skip', reason: 'bad_amounts' };
  const [keeper, ...others] = rows as [DuplicateRow, ...DuplicateRow[]];
  const base = { kind: 'merge', keeperId: keeper.id, removeIds: others.map((r) => r.id), symbol: symbolKey(keeper.symbol) } as const;

  let parts = rows;
  if (likeness(rows) !== 'different') {
    if (!choice) return { kind: 'skip', reason: 'identical_rows' };
    if (choice === 'keep-one') {
      const collapsed = collapse(rows);
      if (!collapsed) return { kind: 'skip', reason: 'repeat_unclear' };
      parts = collapsed;
    }
  }
  if (parts.length === 1) {
    const [only] = parts as [DuplicateRow];
    return { ...base, quantity: only.quantity, avgPrice: only.avgPrice, lots: only.lots, purchaseDate: only.purchaseDate };
  }

  const { quantity, avgPrice } = mergeBySymbol(parts, () => base.symbol, (r) => r, (r, amounts) => ({ ...r, ...amounts }))[0]!;
  if (!usable(quantity)) return { kind: 'skip', reason: 'bad_amounts' };

  const noLots = parts.every((r) => r.lots.length === 0);
  if (noLots && parts.every((r) => r.purchaseDate === parts[0]!.purchaseDate)) {
    return { ...base, quantity, avgPrice, lots: [], purchaseDate: parts[0]!.purchaseDate };
  }
  // Different or partly known dates: one date on the merged holding would claim it for shares it is not about.
  const lots = byDate(parts.flatMap(purchasesOf));
  if (!parts.every(fullyKnown) && checkLots({ quantity, avgPrice }, lots) === 'ok') return { kind: 'skip', reason: 'lots_unclear' };
  return { ...base, quantity, avgPrice, lots, purchaseDate: null };
}

const GROUP_CHOICE = /^([0-9a-f]{24})=(sum|keep-one|skip)$/;

/** `--group=<id>=sum|keep-one|skip` values, keyed by the group's id (its oldest row). Throws on a bad or repeated one. */
export function parseGroupChoices(values: readonly string[]): ReadonlyMap<string, GroupChoice> {
  const choices = new Map<string, GroupChoice>();
  for (const value of values) {
    const match = GROUP_CHOICE.exec(value);
    if (!match || choices.has(match[1]!)) throw new Error('--group is <group id>=sum|keep-one|skip, once per group');
    choices.set(match[1]!, match[2] as GroupChoice);
  }
  return choices;
}

const UNITS = [['d', 86_400_000], ['h', 3_600_000], ['m', 60_000]] as const;

/** A time between two rows, in its largest whole unit. */
export function formatGap(ms: number): string {
  if (!Number.isFinite(ms)) return 'unknown';
  const [unit, size] = UNITS.find(([, size]) => ms >= size) ?? (['s', 1000] as const);
  return `${unit === 's' ? Math.round(ms / size) : Math.floor(ms / size)}${unit}`;
}
