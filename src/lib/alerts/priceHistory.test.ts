import { beforeEach, describe, expect, it, vi } from 'vitest';

const getPricesStrict = vi.hoisted(() => vi.fn<(symbol: string, period: string) => Promise<unknown[] | null>>());
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ getPricesStrict }));
vi.mock('@/lib/dashboard/yahooQuote', () => ({ isTrackedIndexName: (s: string) => s === 'NIFTY 50' }));

import { hasPriceHistory } from './priceHistory';

beforeEach(() => vi.clearAllMocks());

describe('hasPriceHistory', () => {
  it('is false only when the data service says it has none', async () => {
    getPricesStrict.mockResolvedValue(null);
    expect(await hasPriceHistory('GOLDBEES')).toBe(false);
    getPricesStrict.mockResolvedValue([]);
    expect(await hasPriceHistory('TCS')).toBe(true);
  });

  it('does not treat an outage as no history', async () => {
    getPricesStrict.mockRejectedValue(new Error('down'));
    expect(await hasPriceHistory('TCS')).toBe(true);
  });

  it('does not ask for a tracked index, whose history comes from elsewhere', async () => {
    expect(await hasPriceHistory('NIFTY 50')).toBe(true);
    expect(getPricesStrict).not.toHaveBeenCalled();
  });
});
