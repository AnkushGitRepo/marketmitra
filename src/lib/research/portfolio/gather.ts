// Loads what the portfolio report needs (#390): the holdings, each one's row in the data service and its one-year price volatility.
// The data service is passed in so this tests without a network; a holding with no row or no history just has those figures null.
// A read that failed is also named in `gaps`, so the report never passes an outage off as missing data (#1059).

import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import type { ScreenerFilters, ScreenerPage, ScreenerResultRow } from '@/lib/dashboard/screenerSchema';
import type { EnrichedHolding } from '@/lib/dashboard/enrichedHoldings';
import { annualisedVolatility, toPositions, type HoldingFacts, type Position } from './analysis';
import type { DataGaps } from './gaps';
import { holdingCost } from '@/lib/portfolio/valuation';

export interface PortfolioGetters {
  readonly holdings: () => Promise<readonly EnrichedHolding[]>;
  readonly page: (filters: ScreenerFilters) => Promise<ScreenerPage>;
  /** Closing prices over the last year, oldest first; null when none is held. Throws when the service cannot be asked. */
  readonly closes: (symbol: string) => Promise<readonly number[] | null>;
}

/** The report covers this many holdings; a larger book is cut to its biggest by cost, and the report says so. */
export const MAX_HOLDINGS = 25;

export interface PortfolioInputs {
  readonly positions: readonly Position[];
  /** Holdings left out because the book is larger than the report covers. */
  readonly omitted: number;
  readonly gaps: DataGaps;
}

interface Read<T> {
  readonly value: T | null;
  readonly failed: boolean;
}

const rowFor = async (g: PortfolioGetters, symbol: string): Promise<Read<ScreenerResultRow>> => {
  try {
    const page = await g.page({ q: symbol, board: 'all', limit: 10 });
    return { value: page.rows.find((r) => r.symbol.toUpperCase() === symbol.toUpperCase()) ?? null, failed: page.unavailable === true };
  } catch {
    return { value: null, failed: true };
  }
};

const volatilityFor = async (g: PortfolioGetters, symbol: string): Promise<Read<number>> => {
  try {
    const closes = await g.closes(symbol);
    return { value: closes ? annualisedVolatility(closes) : null, failed: false };
  } catch {
    return { value: null, failed: true };
  }
};

/** Null when the user holds nothing. Throws when no holding's figures could be read at all: there is nothing to write from. */
export async function gatherPortfolioInputs(g: PortfolioGetters): Promise<PortfolioInputs | null> {
  const all = await g.holdings();
  if (all.length === 0) return null;
  const chosen = [...all].sort((a, b) => holdingCost(b) - holdingCost(a)).slice(0, MAX_HOLDINGS);
  const read = await Promise.all(
    chosen.map(async (h) => {
      const [row, volatility] = await Promise.all([rowFor(g, h.symbol), volatilityFor(g, h.symbol)]);
      const fundamentals = row.value;
      const facts: HoldingFacts = { symbol: h.symbol, name: h.name, sector: h.sector ?? fundamentals?.sector ?? null, quantity: h.quantity, avgPrice: h.avgPrice, ltp: h.ltp, fundamentals, volatilityPct: volatility.value };
      return { facts, rowFailed: row.failed, pricesFailed: volatility.failed };
    }),
  );
  if (read.every((r) => r.rowFailed && r.pricesFailed)) throw new DataServiceUnavailableError('/screener');
  const gaps: DataGaps = {
    fundamentals: read.flatMap((r) => (r.rowFailed ? [r.facts.symbol] : [])),
    prices: read.flatMap((r) => (r.pricesFailed ? [r.facts.symbol] : [])),
  };
  return { positions: toPositions(read.map((r) => r.facts)), omitted: all.length - chosen.length, gaps };
}
