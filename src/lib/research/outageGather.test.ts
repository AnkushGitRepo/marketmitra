import { describe, expect, it, vi } from 'vitest';
import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';

vi.mock('@/lib/dashboard/enrichedHoldings', () => ({ loadEnrichedHoldings: vi.fn(async () => null) }));
vi.mock('@/lib/dashboard/screener', () => ({ runScreenerPage: vi.fn(), getScreenerFacetsOrNull: vi.fn(async () => null) }));
vi.mock('@/lib/dashboard/fundamentalsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/dashboard/fundamentalsApi')>()),
  getPricesStrict: vi.fn(async () => Promise.reject(new Error('down'))),
}));
vi.mock('@/lib/rag/insightContext', () => ({ retrieveInsightGrounding: vi.fn() }));

import { gatherCompareInputs, type CompareGetters } from './compare/gather';
import { livePortfolioGetters } from './portfolio/liveDeps';
import { gatherSectorInputs } from './sector/gather';
import { themeFacts } from './themeFacts';

// A data service that does not answer must not read as "nothing there" (#744).
describe('outages while gathering', () => {
  it('a comparison passes on a failed lookup instead of calling the company unknown', async () => {
    const resolve = async () => Promise.reject(new DataServiceUnavailableError('/companies/TCS'));
    await expect(gatherCompareInputs(['TCS', 'INFY'], { resolve } as unknown as CompareGetters)).rejects.toThrow(DataServiceUnavailableError);
  });

  it('a sector with no rows because the screener did not answer is an outage, not an unknown theme', async () => {
    const facets = async () => ({ sectors: ['Energy'], industries: [] });
    const page = async () => ({ rows: [], total: 0, unavailable: true as const });
    await expect(gatherSectorInputs('Energy', { facets, page })).rejects.toThrow(DataServiceUnavailableError);
  });

  it('theme facts are not written as "no sector matched" when the facets cannot be read', async () => {
    await expect(themeFacts('Indian Telecom')).rejects.toThrow(DataServiceUnavailableError);
  });

  it('a failed price history read is passed on, not read as "no history" (#1059)', async () => {
    await expect(livePortfolioGetters('u1').closes('TCS')).rejects.toThrow('down');
  });

  it('unreadable holdings are not an empty portfolio', async () => {
    await expect(livePortfolioGetters('u1').holdings()).rejects.toThrow('holdings');
  });
});
