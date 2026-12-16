// The browser ranking must order results as services/fundamentals-api/tests/test_search_index.py does.
import { describe, expect, it } from 'vitest';
import { rankCompanies, searchUniverse, similarity, type UniverseEntry } from './rank';

const e = (symbol: string, name: string, extra: Partial<UniverseEntry> = {}): UniverseEntry => ({ symbol, name, ...extra });
const UNIVERSE = [
  e('RELIANCE', 'Reliance Industries Limited', { isin: 'INE002A01018', market_cap: 1900000 }),
  e('RELINFRA', 'Reliance Infrastructure Limited', { market_cap: 9000 }),
  e('RPOWER', 'Reliance Power Limited', { market_cap: 7000 }),
  e('TCS', 'Tata Consultancy Services Limited', { isin: 'INE467B01029', market_cap: 1400000 }),
  e('TATAMOTORS', 'Tata Motors Limited', { market_cap: 300000 }),
  e('TATASTEEL', 'Tata Steel Limited', { market_cap: 180000 }),
  e('HDFCBANK', 'HDFC Bank Limited', { market_cap: 1200000 }),
  e('M&M', 'Mahindra & Mahindra Limited', { market_cap: 350000 }),
];
const symbols = (q: string) => rankCompanies(UNIVERSE, q, 15).map((r) => r.symbol);

describe('rankCompanies', () => {
  it('puts an exact symbol first', () => expect(symbols('tcs')[0]).toBe('TCS'));
  it('ranks symbol prefixes, biggest first', () => expect(symbols('rel').slice(0, 3)).toEqual(['RELIANCE', 'RELINFRA', 'RPOWER']));
  it('finds a company by a name word', () => expect(symbols('consultancy')).toEqual(['TCS']));
  it('ignores word order', () => expect(symbols('motors tata')).toContain('TATAMOTORS'));
  it('narrows on more words', () => expect(symbols('tata steel')).toEqual(['TATASTEEL']));
  it('matches an ISIN', () => expect(symbols('INE467B01029')).toEqual(['TCS']));
  it('tolerates a typo', () => expect(symbols('relaince')[0]).toBe('RELIANCE'));
  it('finds an ampersand name', () => expect(symbols('mahindra')).toEqual(['M&M']));
  it('lists SME after the main board on a tie', () => {
    const both = [e('AAA', 'Alpha Ltd', { is_sme: true }), e('AAB', 'Alpha Beta Ltd')];
    expect(rankCompanies(both, 'alpha', 15).map((r) => r.symbol)).toEqual(['AAB', 'AAA']);
  });
  it('returns nothing for punctuation only', () => expect(symbols('  & ')).toEqual([]));
});

describe('similarity', () => {
  it('matches difflib ratios', () => {
    expect(similarity('relaince', 'reliance')).toBeCloseTo(0.875, 3);
    expect(similarity('abc', 'xyz')).toBe(0);
  });
});

describe('searchUniverse', () => {
  it('puts matching indices first and keeps the API shape', () => {
    const results = searchUniverse({ companies: UNIVERSE, indices: [{ name: 'NIFTY BANK', symbol: '^NSEBANK' }] }, 'bank');
    expect(results[0]).toEqual({ type: 'index', symbol: '^NSEBANK', name: 'NIFTY BANK', sector: null, series: null, is_sme: false });
    expect(results[1]).toMatchObject({ type: 'company', symbol: 'HDFCBANK' });
  });
});
