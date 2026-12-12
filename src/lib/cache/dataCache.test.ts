import { describe, expect, it } from 'vitest';
import {
  DATA_CACHE_TAGS,
  dataServiceFetchInit,
  revalidateRequestSchema,
  tagsForDataServicePath,
  tagsToExpire,
} from './dataCache';

describe('tagsForDataServicePath', () => {
  it('tags a company path with the broad tag and the symbol tag', () => {
    expect(tagsForDataServicePath('/companies/TCS/peers')).toEqual(['fundamentals', 'fundamentals:TCS']);
    expect(tagsForDataServicePath('/companies/TCS')).toEqual(['fundamentals', 'fundamentals:TCS']);
    expect(tagsForDataServicePath('/companies/TCS/financials/profit_and_loss')).toEqual([
      'fundamentals',
      'fundamentals:TCS',
    ]);
  });

  it('ignores the query string and normalises the symbol to upper case', () => {
    expect(tagsForDataServicePath('/companies/tcs/prices?period=1y')).toEqual(['fundamentals', 'fundamentals:TCS']);
  });

  it('keeps an ampersand in a symbol whether or not the path encodes it', () => {
    expect(tagsForDataServicePath('/companies/M&M/peers')).toEqual(['fundamentals', 'fundamentals:M&M']);
    expect(tagsForDataServicePath('/companies/M%26M/peers')).toEqual(['fundamentals', 'fundamentals:M&M']);
  });

  it('falls back to the broad tag only when the symbol is not usable', () => {
    expect(tagsForDataServicePath('/companies/%E0%A4%A/peers')).toEqual(['fundamentals']);
    expect(tagsForDataServicePath('/companies/has space/peers')).toEqual(['fundamentals']);
    expect(tagsForDataServicePath(`/companies/${'A'.repeat(40)}`)).toEqual(['fundamentals']);
  });

  it('tags each non-company resource with its own tag', () => {
    expect(tagsForDataServicePath('/indices')).toEqual(['fundamentals', 'indices']);
    expect(tagsForDataServicePath('/ipos?status=open')).toEqual(['fundamentals', 'ipos']);
    expect(tagsForDataServicePath('/news?limit=5&include_regulatory=true')).toEqual(['fundamentals', 'news']);
    expect(tagsForDataServicePath('/funds')).toEqual(['fundamentals', 'funds']);
    expect(tagsForDataServicePath('/funds/120403/nav?range=1y')).toEqual(['fundamentals', 'funds']);
    expect(tagsForDataServicePath('/screener?min_market_cap=1000')).toEqual(['fundamentals', 'screener']);
  });

  it('tags the precomputed SIP table with both screener and sip', () => {
    expect(tagsForDataServicePath('/screener/sip?min_market_cap=1000')).toEqual(['fundamentals', 'screener', 'sip']);
  });

  it('gives an unknown path just the broad tag', () => {
    expect(tagsForDataServicePath('/something/new')).toEqual(['fundamentals']);
    expect(tagsForDataServicePath('')).toEqual(['fundamentals']);
  });

  it('never returns a tag outside the documented set or the symbol shape', () => {
    const paths = ['/companies/TCS', '/indices', '/ipos', '/news', '/funds', '/screener', '/screener/sip', '/x'];
    for (const path of paths) {
      for (const tag of tagsForDataServicePath(path)) {
        const ok = (DATA_CACHE_TAGS as readonly string[]).includes(tag) || /^fundamentals:[A-Z0-9&.-]{1,32}$/.test(tag);
        expect(ok, `${path} -> ${tag}`).toBe(true);
      }
    }
  });
});

describe('dataServiceFetchInit', () => {
  it('returns the revalidate window and the path tags for fetch()', () => {
    expect(dataServiceFetchInit('/companies/TCS/peers', 3600)).toEqual({
      next: { revalidate: 3600, tags: ['fundamentals', 'fundamentals:TCS'] },
    });
  });
});

describe('revalidateRequestSchema', () => {
  it('accepts one symbol and normalises it', () => {
    expect(revalidateRequestSchema.parse({ symbol: ' tcs ' })).toEqual({ symbol: 'TCS' });
    expect(revalidateRequestSchema.parse({ symbol: 'm&m' })).toEqual({ symbol: 'M&M' });
  });

  it('accepts one tag from the closed set', () => {
    for (const tag of DATA_CACHE_TAGS) expect(revalidateRequestSchema.parse({ tag })).toEqual({ tag });
  });

  it.each([
    ['both fields', { symbol: 'TCS', tag: 'ipos' }],
    ['neither field', {}],
    ['an unknown tag', { tag: 'everything' }],
    ['a symbol tag typed as a tag', { tag: 'fundamentals:TCS' }],
    ['a bad symbol', { symbol: 'T C S' }],
    ['an over-long symbol', { symbol: 'A'.repeat(33) }],
    ['an empty symbol', { symbol: '  ' }],
    ['a non-string symbol', { symbol: 5 }],
    ['an unknown extra field', { symbol: 'TCS', path: '/x' }],
  ])('rejects %s', (_label, body) => {
    expect(revalidateRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('tagsToExpire', () => {
  it('expires only the symbol tag for a symbol request', () => {
    expect(tagsToExpire({ symbol: 'TCS' })).toEqual(['fundamentals:TCS']);
  });

  it('expires the named tag for a tag request', () => {
    expect(tagsToExpire({ tag: 'ipos' })).toEqual(['ipos']);
    expect(tagsToExpire({ tag: 'fundamentals' })).toEqual(['fundamentals']);
  });
});
