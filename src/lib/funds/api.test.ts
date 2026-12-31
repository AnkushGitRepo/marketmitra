import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import { getFund, getFundFacets, getFundNav, getFundPeers, getFundStrict, listFunds } from './api';

const summary = { scheme_code: 1, base_name: 'A Fund', fund_house: 'A Mutual Fund', category: 'Equity', ret_3y: 12.5 };
const answer = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body))));

afterEach(() => vi.unstubAllGlobals());

describe('fund reads check the shape of what the data service sends (#691)', () => {
  it('passes a readable answer through, extra fields included', async () => {
    answer({ total: 1, limit: 50, offset: 0, items: [summary] });
    expect((await listFunds({}))?.items[0]).toEqual(summary);
    answer(summary);
    expect(await getFund(1)).toEqual(summary);
    answer([summary]);
    expect(await getFundPeers(1)).toEqual([summary]);
    answer([{ date: '2026-01-01', nav: 10.5 }]);
    expect(await getFundNav(1, '1y')).toEqual([{ date: '2026-01-01', nav: 10.5 }]);
  });

  it('accepts a null total only on a page asked without a count (#692)', async () => {
    answer({ total: null, limit: 200, offset: 200, items: [summary] });
    expect((await listFunds({}, { withTotal: false }))?.items).toEqual([summary]);
    expect(await listFunds({})).toBeNull();
  });

  it.each([{}, [], 'oops', { detail: 'error' }])('reads %j in place of a page or a fund as no answer', async (body) => {
    answer(body);
    expect(await listFunds({})).toBeNull();
    expect(await getFund(1)).toBeNull();
    await expect(getFundStrict(1)).rejects.toThrow(DataServiceUnavailableError);
  });

  it('reads a list with an unusable row as no answer', async () => {
    answer({ total: 1, limit: 50, offset: 0, items: [{ scheme_code: 1 }] });
    expect(await listFunds({})).toBeNull();
    answer([{ date: '2026-01-01', nav: 'ten' }]);
    expect(await getFundNav(1, '1y')).toBeNull();
    answer({ detail: 'error' });
    expect(await getFundPeers(1)).toBeNull();
  });

  it('falls back to empty filter options', async () => {
    answer({ detail: 'error' });
    expect(await getFundFacets()).toEqual({ categories: [], sub_categories: {}, fund_houses: [], nav_as_of: null });
  });
});
