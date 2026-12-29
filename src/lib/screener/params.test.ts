import { describe, expect, it } from 'vitest';
import { parseScreenerParams } from './params';

const parse = (qs: string) => parseScreenerParams(new URLSearchParams(qs));

describe('parseScreenerParams board', () => {
  const parse = (q: string) => parseScreenerParams(new URLSearchParams(q));

  it('reads a valid board and leaves it out when absent (the API then means main board)', () => {
    expect(parse('board=sme')).toEqual({ ok: true, filters: { board: 'sme' } });
    expect(parse('board=all')).toEqual({ ok: true, filters: { board: 'all' } });
    expect(parse('roe_min=10')).toEqual({ ok: true, filters: { roe_min: 10 } });
  });

  it('rejects an unknown board', () => {
    expect(parse('board=nasdaq').ok).toBe(false);
  });
});

describe('parseScreenerParams', () => {
  it('parses ranges, text filters, sort and paging', () => {
    expect(
      parse(
        'roe_min=15&pe_max=20&sector=Capital+Goods&q=tata&sort_by=roe&order=asc&limit=50&offset=100',
      ),
    ).toEqual({
      ok: true,
      filters: {
        roe_min: 15,
        pe_max: 20,
        sector: 'Capital Goods',
        q: 'tata',
        sort_by: 'roe',
        order: 'asc',
        limit: 50,
        offset: 100,
      },
    });
  });

  it('ignores empty values', () => {
    expect(parse('roe_min=&sector=')).toEqual({ ok: true, filters: {} });
  });

  it.each([
    ['roe_min=abc', /roe_min must be a number/],
    ['sort_by=symbol', /sort_by/],
    ['order=sideways', /order/],
    ['limit=0', /limit/],
    ['limit=501', /limit/],
    ['limit=2.5', /limit/],
    ['offset=-1', /offset/],
  ])('rejects %s', (qs, message) => {
    const result = parse(qs);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(message);
  });
});

describe('blank range values', () => {
  it('treats a whitespace-only bound as not set, not as 0', () => {
    const parsed = parseScreenerParams(new URLSearchParams('roe_min=%20&pe_max=20'));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.filters.roe_min).toBeUndefined();
      expect(parsed.filters.pe_max).toBe(20);
    }
  });
});

describe('impossible ranges', () => {
  it('rejects a minimum above the maximum, naming the field', () => {
    expect(parse('pe_min=20&pe_max=10')).toEqual({ ok: false, message: 'pe_min cannot be more than pe_max' });
  });

  it('allows equal bounds', () => {
    expect(parse('pe_min=10&pe_max=10').ok).toBe(true);
  });
});
