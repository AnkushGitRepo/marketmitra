// Purchase lots (#414): optional detail under a holding, for tax only. The holding stays the source of truth for
// quantity and average price; lots are used only while they add up to it. Pure: no database here.

import { z } from 'zod';
import { parseDate, toDateString, type Lot } from './india';

export const MAX_LOTS = 50;
const QUANTITY_TOLERANCE = 1e-6;
/** How far the lots' average cost may sit from the holding's, as a share of it: brokers round the average. */
const COST_TOLERANCE = 0.01;
const FIGURE = z.number().positive().finite().max(1_000_000_000_000);

export interface PurchaseLot {
  readonly quantity: number;
  readonly price: number;
  /** YYYY-MM-DD. */
  readonly purchaseDate: string;
}

export type LotsStatus = 'none' | 'ok' | 'quantity_mismatch' | 'cost_mismatch';

export interface LotHolding {
  readonly quantity: number;
  readonly avgPrice: number;
}

export function lotsSchema(today: Date) {
  const day = toDateString(today);
  const purchaseDate = z.string().refine((s) => parseDate(s) !== null && s <= day, { message: 'Enter a real date, today or earlier' });
  return z.object({ lots: z.array(z.object({ quantity: FIGURE, price: FIGURE, purchaseDate })).max(MAX_LOTS) });
}

export function checkLots(holding: LotHolding, lots: readonly PurchaseLot[]): LotsStatus {
  if (lots.length === 0) return 'none';
  const quantity = lots.reduce((s, l) => s + l.quantity, 0);
  if (Math.abs(quantity - holding.quantity) > QUANTITY_TOLERANCE) return 'quantity_mismatch';
  const cost = lots.reduce((s, l) => s + l.quantity * l.price, 0);
  const expected = holding.quantity * holding.avgPrice;
  return Math.abs(cost - expected) > expected * COST_TOLERANCE ? 'cost_mismatch' : 'ok';
}

export const byDate = (lots: readonly PurchaseLot[]): PurchaseLot[] => [...lots].sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));

/** Shown after a change leaves saved lots not adding up (#679). One wording for every screen. */
export function lotsStaleMessage(symbols: readonly string[]): string {
  const one = symbols.length === 1;
  return `Check lots: the purchase lots saved for ${symbols.join(', ')} no longer add up to ${one ? 'the holding' : 'those holdings'}, so the Tax page counts ${one ? 'it' : 'each'} as one purchase. Your lots are kept.`;
}

/** The rows the tax view works on: the user's lots, oldest first, or the whole holding as one lot. */
export function taxLotsFor(
  holding: LotHolding & { id: string; symbol: string; ltp: number | null },
  lots: readonly PurchaseLot[],
  singleDate: string | null
): Lot[] {
  const base = { holdingId: holding.id, symbol: holding.symbol, ltp: holding.ltp };
  if (checkLots(holding, lots) !== 'ok') {
    return [{ ...base, lotId: holding.id, quantity: holding.quantity, avgPrice: holding.avgPrice, purchaseDate: singleDate }];
  }
  return byDate(lots).map((l, i) => ({ ...base, lotId: `${holding.id}:${i}`, quantity: l.quantity, avgPrice: l.price, purchaseDate: l.purchaseDate }));
}
