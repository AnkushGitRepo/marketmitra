import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ getCompanyStrict: vi.fn(), searchSymbolsStrict: vi.fn() }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => h);

import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import { answerOutages, HoldingsUnavailableError, strictLookups } from './outage';
import { resolveSymbol } from './resolveSymbol';

beforeEach(() => vi.clearAllMocks());

const request = new Request('http://localhost/x');
const answer = (err: Error) => answerOutages(async () => Promise.reject(err))(request);

describe('answerOutages', () => {
  it('answers 503 with a plain message when the data service or the holdings cannot be read', async () => {
    const data = await answer(new DataServiceUnavailableError('/companies/TCS'));
    expect(data.status).toBe(503);
    expect((await data.json()).error).toBe('The market data service is not answering right now. Try again in a minute.');
    const holdings = await answer(new HoldingsUnavailableError());
    expect(holdings.status).toBe(503);
    expect((await holdings.json()).error).toBe('Could not load your holdings. Try again in a minute.');
  });
  it('leaves any other error alone', async () => {
    await expect(answer(new Error('boom'))).rejects.toThrow('boom');
  });
});

describe('strictLookups', () => {
  it('searches for a typed name without asking for it as a symbol, which the service rejects', async () => {
    h.searchSymbolsStrict.mockResolvedValue([{ type: 'company', symbol: 'TATAMOTORS', name: 'Tata Motors' }]);
    h.getCompanyStrict.mockResolvedValue({ name: 'Tata Motors' });
    expect(await resolveSymbol('tata motors', strictLookups)).toEqual({ symbol: 'TATAMOTORS', name: 'Tata Motors' });
    expect(h.getCompanyStrict).toHaveBeenCalledTimes(1);
    expect(h.getCompanyStrict).toHaveBeenCalledWith('TATAMOTORS');
  });
  it('lets an outage through instead of reporting no such company', async () => {
    h.getCompanyStrict.mockRejectedValue(new DataServiceUnavailableError('/companies/TCS'));
    await expect(resolveSymbol('TCS', strictLookups)).rejects.toThrow(DataServiceUnavailableError);
  });
});
