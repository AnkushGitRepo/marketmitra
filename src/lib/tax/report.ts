// Builds the tax view of a user's holdings (#414): used by the Portfolio page, GET /api/tax and Mitra.

import { getEnrichedHoldings } from '@/lib/dashboard/enrichedHoldings';
import { resolveBooked, type BookedGains } from './booked';
import { getBooked } from './bookedStore';
import { listPurchaseDates } from './dates';
import { listLots } from './lotStore';
import { checkLots, taxLotsFor, type LotsStatus, type PurchaseLot } from './lots';
import {
  LONG_TERM_MONTHS, LTCG_EXEMPTION, LTCG_RATE, RULES_AS_OF, STCG_RATE,
  financialYear, harvestCandidates, lotTax, markSellOrder, summarise,
  type HarvestCandidate, type LotTax, type TaxSummary,
} from './india';

export interface LotHoldingView {
  readonly holdingId: string;
  readonly symbol: string;
  readonly quantity: number;
  readonly avgPrice: number;
  /** What the user saved; `status` says whether the figures below use it. */
  readonly lots: readonly PurchaseLot[];
  readonly status: LotsStatus;
}

export interface TaxReport {
  readonly holdings: readonly LotHoldingView[];
  /** The day the report is for, YYYY-MM-DD. */
  readonly today: string;
  readonly financialYear: { readonly label: string; readonly end: string; readonly daysLeft: number };
  readonly rules: { readonly asOf: string; readonly stcgRate: number; readonly ltcgRate: number; readonly ltcgExemption: number; readonly longTermMonths: number };
  readonly lots: readonly LotTax[];
  readonly summary: TaxSummary;
  /** The already-booked gains the figures above use. */
  readonly booked: BookedGains;
  readonly harvest: readonly HarvestCandidate[];
  readonly note: string;
}

export const TAX_NOTE =
  'An estimate to help you plan, not tax advice. It ignores surcharge, cess, brokerage, STT and carried-forward losses. A holding is one lot unless you split it into purchases, the oldest shares are assumed to be sold first (as if all were in one demat account), and shares bought before 1 February 2018 are left out.';

/** `given` overrides the saved booked gains for this one report; nothing is saved. */
export async function buildTaxReport(userId: string, today: Date, given: Partial<BookedGains> = {}): Promise<TaxReport> {
  const fy = financialYear(today);
  const [holdings, dates, saved, savedLots] = await Promise.all([
    getEnrichedHoldings(userId),
    listPurchaseDates(userId).catch(() => ({}) as Record<string, string>),
    getBooked(userId, fy.label),
    listLots(userId),
  ]);
  const booked = resolveBooked(saved, given);
  const rows = holdings.flatMap((h) => taxLotsFor(h, savedLots[h.id] ?? [], dates[h.id] ?? null));
  const lots = markSellOrder(rows.map((row) => lotTax(row, today)));
  return {
    today: today.toISOString().slice(0, 10),
    financialYear: { label: fy.label, end: fy.end.toISOString().slice(0, 10), daysLeft: fy.daysLeft },
    rules: { asOf: RULES_AS_OF, stcgRate: STCG_RATE, ltcgRate: LTCG_RATE, ltcgExemption: LTCG_EXEMPTION, longTermMonths: LONG_TERM_MONTHS },
    holdings: holdings.map((h) => {
      const own = savedLots[h.id] ?? [];
      return { holdingId: h.id, symbol: h.symbol, quantity: h.quantity, avgPrice: h.avgPrice, lots: own, status: checkLots(h, own) };
    }),
    lots,
    summary: summarise(lots, booked.short, booked.long),
    booked,
    harvest: harvestCandidates(lots, booked.short, booked.long),
    note: TAX_NOTE,
  };
}
