import { describe, expect, it } from 'vitest';
import {
  STOCK_SIP_AMOUNTS,
  STOCK_SIP_FREQUENCIES,
  STOCK_SIP_STEP_UPS,
  STOCK_SIP_YEARS,
  simulateStockSip,
  type StockPricePoint,
} from './sip';

const DAY_MS = 86_400_000;

function dailyPrices(days: number, annualRate: number, startPrice = 100, end = '2026-11-17'): StockPricePoint[] {
  const endMs = Date.parse(`${end}T00:00:00Z`);
  const daily = (1 + annualRate) ** (1 / 365);
  return Array.from({ length: days }, (_, i) => ({
    date: new Date(endMs - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10),
    close: startPrice * daily ** i,
  }));
}

describe('presets', () => {
  it('exposes the expected stock SIP presets', () => {
    expect(STOCK_SIP_AMOUNTS).toEqual([2_000, 5_000, 10_000, 25_000]);
    expect(STOCK_SIP_YEARS).toEqual([1, 3, 5, 10]);
    expect(STOCK_SIP_FREQUENCIES).toEqual(['monthly', 'weekly']);
    expect(STOCK_SIP_STEP_UPS).toEqual([0, 10, 15]);
  });
});

describe('simulateStockSip — whole-share & cash-rollover ledger', () => {
  it('buys 0 shares when budget < share price and rolls cash to the next installment', () => {
    // 1Y flat at ₹4,000/share with ₹2,000/mo budget:
    // Month 1: cash 2000 -> 0 shares (cash 2000 left)
    // Month 2: cash 4000 -> 1 share  (cash 0 left)
    // ... over 12 months: 6 shares bought, ₹0 left, ₹24,000 invested, ₹24,000 corpus
    const series = dailyPrices(400, 0, 4_000);
    const result = simulateStockSip(series, { amount: 2_000, years: 1, frequency: 'monthly', stepUpPct: 0 });
    expect(result).not.toBeNull();
    expect(result?.points[0]?.sharesBought).toBe(0);
    expect(result?.points[0]?.sharesHeld).toBe(0);
    expect(result?.points[0]?.cashWallet).toBe(2_000);
    expect(result?.points[1]?.sharesBought).toBe(1);
    expect(result?.points[1]?.sharesHeld).toBe(1);
    expect(result?.points[1]?.cashWallet).toBe(0);
    expect(result?.shares).toBe(6);
    expect(result?.uninvestedCash).toBe(0);
    expect(result?.invested).toBe(24_000);
    expect(result?.value).toBe(24_000);
    expect(result?.xirr).toBeCloseTo(0, 3);
  });

  it('tracks leftover rupee cash accurately across multi-share rollovers', () => {
    // 1Y flat at ₹3,000/share with ₹5,000/mo budget (12 months = ₹60,000 invested):
    // Month 1: 5000 -> 1 share, 2000 cash
    // Month 2: 7000 -> 2 shares, 1000 cash
    // Month 3: 6000 -> 2 shares, 0 cash
    // Total 20 shares bought, ₹0 uninvested cash.
    // With 13 months? Wait: for 1Y (12 months) at ₹5k/mo = 20 exact shares.
    // Test ₹4,000/mo at ₹3,000/share over 12 months (₹48,000 total -> 16 exact shares).
    // Test ₹5,000/mo at ₹3,500/share over 12 months (₹60,000 total -> 17 shares = ₹59,500 spent, ₹500 cash left).
    const series = dailyPrices(400, 0, 3_500);
    const result = simulateStockSip(series, { amount: 5_000, years: 1, frequency: 'monthly', stepUpPct: 0 });
    expect(result?.shares).toBe(17);
    expect(result?.uninvestedCash).toBeCloseTo(500, 6);
    expect(result?.equityValue).toBeCloseTo(59_500, 6);
    expect(result?.value).toBeCloseTo(60_000, 6);
    expect(result?.avgBuyPrice).toBeCloseTo(3_500, 6);
  });

  it('handles ultra-high-priced stocks where 0 shares are ever bought', () => {
    const series = dailyPrices(400, 0, 50_000);
    const result = simulateStockSip(series, { amount: 1_000, years: 1, frequency: 'monthly', stepUpPct: 0 });
    expect(result?.shares).toBe(0);
    expect(result?.avgBuyPrice).toBeNull();
    expect(result?.uninvestedCash).toBe(12_000);
    expect(result?.equityValue).toBe(0);
    expect(result?.value).toBe(12_000);
    expect(result?.xirr).toBeCloseTo(0, 3);
  });
});

describe('simulateStockSip — frequency, step-up, XIRR, drawdown, benchmark', () => {
  it('supports weekly installments', () => {
    const series = dailyPrices(400, 0.12, 50);
    const result = simulateStockSip(series, { amount: 2_000, years: 1, frequency: 'weekly', stepUpPct: 0 });
    expect(result).not.toBeNull();
    expect(result?.instalments).toBeGreaterThanOrEqual(52);
    expect(result?.instalments).toBeLessThanOrEqual(53);
    expect(result?.xirr).toBeCloseTo(12, 1);
  });

  it('applies annual step-up percentage after each completed year', () => {
    // 3Y monthly at ₹10,000 with 10% annual step-up:
    // Year 1: 12 * 10,000 = 1,20,000
    // Year 2: 12 * 11,000 = 1,32,000
    // Year 3: 12 * 12,100 = 1,45,200 -> Total = 3,97,200
    const series = dailyPrices(4 * 366, 0.1, 20);
    const result = simulateStockSip(series, { amount: 10_000, years: 3, frequency: 'monthly', stepUpPct: 10 });
    expect(result?.instalments).toBe(36);
    expect(result?.invested).toBe(397_200);
    expect(result?.points[0]?.invested).toBe(10_000);
    expect(result?.points[12]?.invested).toBe(120_000 + 11_000);
  });

  it('computes XIRR accurately for high positive and negative compounding', () => {
    const bull = simulateStockSip(dailyPrices(4 * 366, 1.5, 5), {
      amount: 10_000,
      years: 3,
      frequency: 'monthly',
      stepUpPct: 0,
    });
    expect(bull?.xirr).not.toBeNull();
    expect(bull?.xirr ?? 0).toBeCloseTo(150, 0);

    const bear = simulateStockSip(dailyPrices(4 * 366, -0.25, 100), {
      amount: 10_000,
      years: 3,
      frequency: 'monthly',
      stepUpPct: 0,
    });
    expect(bear?.xirr ?? 0).toBeLessThan(0);
  });

  it('computes max SIP corpus drawdown % across a mid-tenure crash', () => {
    const base = dailyPrices(4 * 366, 0, 100);
    // Crash price to 40 during months 18..24, then recover to 100.
    const crashed = base.map((p, idx) => (idx > 600 && idx < 900 ? { ...p, close: 40 } : p));
    const result = simulateStockSip(crashed, { amount: 10_000, years: 3, frequency: 'monthly', stepUpPct: 0 });
    expect(result?.maxDrawdownPct ?? 0).toBeLessThan(-30);
  });

  it('computes Nifty 50 benchmark SIP and alpha on the same installment schedule', () => {
    const stock = dailyPrices(4 * 366, 0.2, 50);
    const nifty = dailyPrices(4 * 366, 0.12, 20_000);
    const result = simulateStockSip(
      stock,
      { amount: 10_000, years: 3, frequency: 'monthly', stepUpPct: 10 },
      nifty,
    );
    expect(result?.benchmarkValue).not.toBeNull();
    expect(result?.benchmarkXirr).toBeCloseTo(12, 1);
    expect(result?.xirr).toBeCloseTo(20, 1);
    expect(result?.alphaPct).toBeCloseTo(8, 1);
    expect(result?.points.every((p) => p.benchmarkCorpusValue !== null)).toBe(true);
  });

  it('still returns stock SIP when benchmark history is too short or omitted', () => {
    const stock = dailyPrices(4 * 366, 0.12, 50);
    const shortNifty = dailyPrices(180, 0.1, 20_000);
    const result = simulateStockSip(
      stock,
      { amount: 5_000, years: 3, frequency: 'monthly', stepUpPct: 0 },
      shortNifty,
    );
    expect(result).not.toBeNull();
    expect(result?.benchmarkValue).toBeNull();
    expect(result?.alphaPct).toBeNull();
  });

  it('refuses short history, invalid params, and non-positive prices without mutating inputs', () => {
    const series = dailyPrices(2 * 366, 0.1, 100);
    const copy = JSON.stringify(series);
    expect(simulateStockSip(series, { amount: 5_000, years: 5, frequency: 'monthly', stepUpPct: 0 })).toBeNull();
    expect(simulateStockSip(series, { amount: 0, years: 1, frequency: 'monthly', stepUpPct: 0 })).toBeNull();
    expect(simulateStockSip(series, { amount: 5_000, years: 1, frequency: 'monthly', stepUpPct: -5 })).toBeNull();
    const bad = series.map((p, i) => (i === series.length - 40 ? { ...p, close: 0 } : p));
    expect(simulateStockSip(bad, { amount: 5_000, years: 1, frequency: 'monthly', stepUpPct: 0 })).toBeNull();
    expect(JSON.stringify(series)).toBe(copy);
  });
});
