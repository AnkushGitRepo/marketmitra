import { describe, expect, it, vi } from 'vitest';
import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import type { EnrichedHolding } from '@/lib/dashboard/enrichedHoldings';
import { fundamentals } from './fixtures';
import { MAX_HOLDINGS, gatherPortfolioInputs, type PortfolioGetters } from './gather';

const holding = (symbol: string, qty = 10, avg = 100): EnrichedHolding => ({ symbol, name: symbol, sector: 'Utilities', quantity: qty, avgPrice: avg, ltp: avg, dayChange: null, dayChangePct: null }) as EnrichedHolding;
const rising = Array.from({ length: 100 }, (_, i) => 100 + (i % 7));

const getters = (over: Partial<PortfolioGetters> = {}): PortfolioGetters => ({
  holdings: async () => [holding('IGL'), holding('PNB')],
  page: async (f) => ({ rows: [fundamentals(String(f.q).toUpperCase())], total: 1 }),
  closes: async () => rising,
  ...over,
});

describe('gatherPortfolioInputs', () => {
  it('is null for an empty portfolio', async () => {
    expect(await gatherPortfolioInputs(getters({ holdings: async () => [] }))).toBeNull();
  });

  it('attaches each holding’s row and volatility', async () => {
    const inputs = await gatherPortfolioInputs(getters());
    expect(inputs?.positions.map((p) => p.symbol).sort()).toEqual(['IGL', 'PNB']);
    expect(inputs?.positions[0].fundamentals?.symbol).toBeTruthy();
    expect(inputs?.positions[0].volatilityPct).toBeGreaterThan(0);
  });

  const down = () => vi.fn().mockRejectedValue(new Error('down'));
  const unavailablePage = async () => ({ rows: [], total: 0, unavailable: true as const });

  it('names nothing as unread when every lookup answers, even with no row or history', async () => {
    const inputs = await gatherPortfolioInputs(getters({ page: async () => ({ rows: [], total: 0 }), closes: async () => null }));
    expect(inputs?.gaps).toEqual({ fundamentals: [], prices: [] });
  });

  it('keeps a holding whose company figures could not be read, and names it (#1059)', async () => {
    const inputs = await gatherPortfolioInputs(getters({ page: unavailablePage }));
    expect(inputs?.positions).toHaveLength(2);
    expect(inputs?.positions.every((p) => p.fundamentals === null && p.volatilityPct !== null)).toBe(true);
    expect([...(inputs?.gaps.fundamentals ?? [])].sort()).toEqual(['IGL', 'PNB']);
    expect(inputs?.gaps.prices).toEqual([]);
  });

  it('names the holdings whose price history could not be read (#1059)', async () => {
    const inputs = await gatherPortfolioInputs(getters({ closes: down() }));
    expect([...(inputs?.gaps.prices ?? [])].sort()).toEqual(['IGL', 'PNB']);
  });

  it('is an outage when nothing could be read for any holding (#1059)', async () => {
    await expect(gatherPortfolioInputs(getters({ page: unavailablePage, closes: down() }))).rejects.toThrow(DataServiceUnavailableError);
  });

  it('does not take a different symbol’s row for a contains-match', async () => {
    const inputs = await gatherPortfolioInputs(getters({ holdings: async () => [holding('PNB')], page: async () => ({ rows: [fundamentals('PNBHOUSING')], total: 1 }) }));
    expect(inputs?.positions[0].fundamentals).toBeNull();
  });

  it('covers the biggest holdings by cost and says how many it left out', async () => {
    const many = Array.from({ length: MAX_HOLDINGS + 3 }, (_, i) => holding(`S${i}`, 1, 100 + i));
    const inputs = await gatherPortfolioInputs(getters({ holdings: async () => many }));
    expect(inputs?.positions).toHaveLength(MAX_HOLDINGS);
    expect(inputs?.omitted).toBe(3);
  });
});
