import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fApi = {
  getCompanyStrict: vi.fn(),
  getRatiosStrict: vi.fn(),
  getShareholdingStrict: vi.fn(),
  getPeersStrict: vi.fn(),
  getDocumentsStrict: vi.fn(),
  getFinancialsStrict: vi.fn(),
  getQuotesWithStatus: vi.fn(),
};

vi.mock('./fundamentalsApi', () => fApi);

const { getStockAggregate } = await import('./stockAggregate');
const { DataServiceUnavailableError } = await import('./dataServiceError');

beforeEach(() => {
  for (const m of Object.values(fApi)) m.mockReset();
});
afterEach(() => vi.clearAllMocks());

describe('getStockAggregate', () => {
  it('returns found:false with a hint when the company is unknown', async () => {
    fApi.getCompanyStrict.mockResolvedValue(null);
    const out = await getStockAggregate('ZZZZ');
    expect(out.found).toBe(false);
    if (!out.found) expect(out.message).toMatch(/search_symbols|api\/search/);
    expect(fApi.getQuotesWithStatus).not.toHaveBeenCalled();
  });

  it('fetches every section by default, including a live quote', async () => {
    fApi.getCompanyStrict.mockResolvedValue({ symbol: 'RELIANCE', name: 'Reliance' });
    fApi.getQuotesWithStatus.mockResolvedValue({ quotes: [{ symbol: 'RELIANCE', price: '1400', source_tier: 'yahoo_finance2' }], fallbackFailed: false });
    fApi.getRatiosStrict.mockResolvedValue(null);
    fApi.getShareholdingStrict.mockResolvedValue(null);
    fApi.getPeersStrict.mockResolvedValue(null);
    fApi.getDocumentsStrict.mockResolvedValue(null);
    fApi.getFinancialsStrict.mockResolvedValue(null);

    const out = await getStockAggregate('reliance');
    expect(out.found).toBe(true);
    if (!out.found) throw new Error('unreachable');
    expect(out.quote?.price).toBe('1400');
    expect(out.ratios).toEqual([]);
    expect(out.financials?.profit_and_loss).toEqual([]);
    expect(fApi.getFinancialsStrict).toHaveBeenCalledTimes(3);
  });

  it('narrows to only the requested sections', async () => {
    fApi.getCompanyStrict.mockResolvedValue({ symbol: 'TCS', name: 'TCS' });
    const out = await getStockAggregate('TCS', ['company']);
    expect(out.found).toBe(true);
    if (!out.found) throw new Error('unreachable');
    expect(out.company).toBeDefined();
    expect(out.quote).toBeUndefined();
    expect(out.ratios).toBeUndefined();
    expect(fApi.getQuotesWithStatus).not.toHaveBeenCalled();
    expect(fApi.getRatiosStrict).not.toHaveBeenCalled();
  });

  it('throws, not found:false, when the company cannot be asked for', async () => {
    fApi.getCompanyStrict.mockRejectedValue(new DataServiceUnavailableError('/x'));
    await expect(getStockAggregate('TCS')).rejects.toThrow(DataServiceUnavailableError);
  });

  it('names the sections it could not read and leaves them out instead of answering empty', async () => {
    fApi.getCompanyStrict.mockResolvedValue({ symbol: 'TCS', name: 'TCS' });
    fApi.getQuotesWithStatus.mockResolvedValue({ quotes: [], fallbackFailed: true });
    fApi.getRatiosStrict.mockRejectedValue(new DataServiceUnavailableError('/x'));
    fApi.getShareholdingStrict.mockResolvedValue([]);
    fApi.getPeersStrict.mockResolvedValue(null);
    fApi.getDocumentsStrict.mockResolvedValue([]);
    fApi.getFinancialsStrict.mockImplementation((_symbol: string, type: string) =>
      type === 'cash_flow' ? Promise.reject(new DataServiceUnavailableError('/x')) : Promise.resolve([])
    );

    const out = await getStockAggregate('TCS');
    if (!out.found) throw new Error('unreachable');
    expect(out.unavailable).toEqual(['quote', 'ratios', 'financials']);
    expect(out.quote).toBeUndefined();
    expect(out.ratios).toBeUndefined();
    expect(out.financials).toBeUndefined();
    expect(out.shareholding).toEqual([]);
    expect(out.peers).toEqual([]);
  });

  it('has no unavailable list when every section answered, including with nothing', async () => {
    fApi.getCompanyStrict.mockResolvedValue({ symbol: 'TCS', name: 'TCS' });
    fApi.getQuotesWithStatus.mockResolvedValue({ quotes: [], fallbackFailed: false });
    const out = await getStockAggregate('TCS', ['quote']);
    if (!out.found) throw new Error('unreachable');
    expect(out.quote).toBeNull();
    expect(out).not.toHaveProperty('unavailable');
  });
});
