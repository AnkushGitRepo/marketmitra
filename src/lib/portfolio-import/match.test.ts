import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchResultOut } from '@/lib/dashboard/fundamentalsApi';

const searchSymbols = vi.fn<(q: string) => Promise<SearchResultOut[]>>();
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ searchSymbolsStrict: (q: string) => searchSymbols(q) }));

const { matchHolding } = await import('./match');
const { DataServiceUnavailableError } = await import('@/lib/dashboard/dataServiceError');

beforeEach(() => {
  searchSymbols.mockReset();
});

describe('matchHolding', () => {
  it('is unmatched when there is nothing to query', async () => {
    const result = await matchHolding({ rawSymbol: null, rawName: null, quantity: 1, avgPrice: 1 });
    expect(result).toEqual({ matchStatus: 'unmatched', matchedSymbol: null, matchedName: null, candidates: [] });
    expect(searchSymbols).not.toHaveBeenCalled();
  });

  it('matches confidently on an exact symbol hit', async () => {
    searchSymbols.mockResolvedValue([
      { type: 'company', symbol: 'TCS', name: 'Tata Consultancy Services' },
    ]);
    const result = await matchHolding({ rawSymbol: 'TCS', rawName: null, quantity: 10, avgPrice: 3200 });
    expect(result).toEqual({
      matchStatus: 'matched',
      matchedSymbol: 'TCS',
      matchedName: 'Tata Consultancy Services',
      candidates: [],
    });
  });

  it('matches confidently on a near-exact name hit', async () => {
    searchSymbols.mockResolvedValue([
      { type: 'company', symbol: 'TCS', name: 'Tata Consultancy Services Limited' },
    ]);
    const result = await matchHolding({
      rawSymbol: null,
      rawName: 'Tata Consultancy Services Ltd',
      quantity: 10,
      avgPrice: 3200,
    });
    expect(result.matchStatus).toBe('matched');
    expect(result.matchedSymbol).toBe('TCS');
  });

  it('is ambiguous when two candidates are both plausible', async () => {
    searchSymbols.mockResolvedValue([
      { type: 'company', symbol: 'TATAMOTORS', name: 'Tata Motors' },
      { type: 'company', symbol: 'TATASTEEL', name: 'Tata Steel' },
    ]);
    const result = await matchHolding({ rawSymbol: null, rawName: 'Tata', quantity: 1, avgPrice: 1 });
    expect(result.matchStatus).toBe('ambiguous');
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.matchedSymbol).toBeNull();
  });

  it('is unmatched when nothing close comes back', async () => {
    searchSymbols.mockResolvedValue([{ type: 'company', symbol: 'INFY', name: 'Infosys' }]);
    const result = await matchHolding({
      rawSymbol: 'ZZZZZ',
      rawName: 'Completely Unrelated Corp',
      quantity: 1,
      avgPrice: 1,
    });
    expect(result.matchStatus).toBe('unmatched');
  });

  it('ignores index results from search — only companies can be a holding', async () => {
    searchSymbols.mockResolvedValue([{ type: 'index', symbol: 'NIFTY50', name: 'Nifty 50' }]);
    const result = await matchHolding({ rawSymbol: 'NIFTY50', rawName: null, quantity: 1, avgPrice: 1 });
    expect(result.matchStatus).toBe('unmatched');
  });

  it('does not accept a lone partial name match on its own', async () => {
    searchSymbols.mockResolvedValue([{ type: 'company', symbol: 'TATAMOTORS', name: 'Tata Motors Limited' }]);
    const result = await matchHolding({ rawSymbol: null, rawName: 'Tata', quantity: 1, avgPrice: 1 });
    expect(result).toMatchObject({ matchStatus: 'ambiguous', matchedSymbol: null, candidates: [{ symbol: 'TATAMOTORS' }] });
  });

  it('does not accept a lone look-alike ticker', async () => {
    searchSymbols.mockResolvedValue([{ type: 'company', symbol: 'HDFCAMC', name: 'HDFC Asset Management' }]);
    const result = await matchHolding({ rawSymbol: 'HDFC', rawName: null, quantity: 1, avgPrice: 1 });
    expect(result.matchStatus).not.toBe('matched');
  });

  it('matches a name that differs only by the company suffix', async () => {
    searchSymbols.mockResolvedValue([{ type: 'company', symbol: 'INFY', name: 'Infosys Limited' }]);
    const result = await matchHolding({ rawSymbol: null, rawName: 'Infosys Ltd.', quantity: 1, avgPrice: 1 });
    expect(result).toMatchObject({ matchStatus: 'matched', matchedSymbol: 'INFY' });
  });

  it('prefers the exact ticker over a closer-looking name', async () => {
    searchSymbols.mockResolvedValue([
      { type: 'company', symbol: 'ITC', name: 'ITC Limited' },
      { type: 'company', symbol: 'ITCHOTELS', name: 'ITC Hotels Limited' },
    ]);
    const result = await matchHolding({ rawSymbol: 'itc', rawName: 'ITC Hotels', quantity: 1, avgPrice: 1 });
    expect(result).toMatchObject({ matchStatus: 'matched', matchedSymbol: 'ITC' });
  });

  const down = () => Promise.reject(new DataServiceUnavailableError('/search'));
  const unavailable = { matchStatus: 'unavailable', matchedSymbol: null, matchedName: null, candidates: [] };

  it('is unavailable, not unmatched, when the search cannot be asked', async () => {
    searchSymbols.mockImplementation(down);
    expect(await matchHolding({ rawSymbol: 'TCS', rawName: null, quantity: 1, avgPrice: 1 })).toEqual(unavailable);
  });

  it('does not guess from the answers it did get when another lookup failed', async () => {
    searchSymbols.mockImplementation((q) => (q === 'Infosys Limited' ? down() : Promise.resolve([{ type: 'company', symbol: 'INFY', name: 'Infosys Limited' }])));
    expect(await matchHolding({ rawSymbol: null, rawName: 'Infosys Limited', quantity: 1, avgPrice: 1 })).toEqual(unavailable);
  });

  it('still matches an exact ticker when another lookup failed', async () => {
    searchSymbols.mockImplementation((q) => (q === 'TCS' ? Promise.resolve([{ type: 'company', symbol: 'TCS', name: 'Tata Consultancy Services' }]) : down()));
    const result = await matchHolding({ rawSymbol: 'TCS', rawName: 'Tata Consultancy', quantity: 1, avgPrice: 1 });
    expect(result).toMatchObject({ matchStatus: 'matched', matchedSymbol: 'TCS' });
  });

  it('does not swallow other errors', async () => {
    searchSymbols.mockRejectedValue(new TypeError('bug'));
    await expect(matchHolding({ rawSymbol: 'TCS', rawName: null, quantity: 1, avgPrice: 1 })).rejects.toThrow('bug');
  });
});

describe('matchHolding searches (#973)', () => {
  const tcs = { type: 'company' as const, symbol: 'TCS', name: 'Tata Consultancy Services' };
  const row = { rawSymbol: 'TCS', rawName: 'Tata Consultancy Services Ltd', quantity: 1, avgPrice: 1 };

  it('asks once when the ticker is found exactly', async () => {
    searchSymbols.mockResolvedValue([tcs]);
    expect((await matchHolding(row)).matchedSymbol).toBe('TCS');
    expect(searchSymbols.mock.calls).toEqual([['TCS']]);
  });

  it('asks for the name fragments when the ticker is not found, without asking for the ticker twice', async () => {
    searchSymbols.mockImplementation(async (q) => (q === 'TCS' ? [] : [tcs]));
    expect((await matchHolding(row)).matchedSymbol).toBe('TCS');
    expect(searchSymbols.mock.calls.map(([q]) => q)).toEqual(['TCS', 'Tata Consultancy Services Ltd', 'Tata Consultancy', 'Tata']);
  });
});
