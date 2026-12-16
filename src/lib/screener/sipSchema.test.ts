import { describe, expect, it } from 'vitest';
import {
  buildStockSipQuery,
  corpusFieldForTenure,
  DEFAULT_SIP_MIN_AVG_VOLUME,
  DEFAULT_SIP_MIN_MARKET_CAP,
  formatCompactInr,
  parseStockSipParams,
  withStockSipDefaults,
  xirrFieldForTenure,
} from './sipSchema';

describe('sipSchema', () => {
  it('applies institutional penny-stock and liquidity defaults when omitted', () => {
    const parsed = parseStockSipParams(new URLSearchParams());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const effective = withStockSipDefaults(parsed.filters);
    expect(effective.min_market_cap).toBe(DEFAULT_SIP_MIN_MARKET_CAP);
    expect(effective.min_avg_volume).toBe(DEFAULT_SIP_MIN_AVG_VOLUME);
    expect(effective.sort_by).toBe('sip_xirr_5y');
    expect(effective.order).toBe('desc');
    expect(effective.limit).toBe(50);
  });

  it('allows explicit zero floors to explore the full universe', () => {
    const parsed = parseStockSipParams(
      new URLSearchParams('min_market_cap=0&min_avg_volume=0&tenure=3Y&market_cap_tier=Mid&max_price=3000'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const effective = withStockSipDefaults(parsed.filters);
    expect(effective.min_market_cap).toBe(0);
    expect(effective.min_avg_volume).toBe(0);
    expect(effective.market_cap_tier).toBe('Mid');
    expect(effective.max_price).toBe(3000);
    expect(effective.sort_by).toBe('sip_xirr_3y');
  });

  it('builds query strings for fundamentals-api /screener/sip', () => {
    const qs = buildStockSipQuery({
      sector: 'Information Technology',
      market_cap_tier: 'Large',
      min_market_cap: 1000,
      min_avg_volume: 50000,
      max_price: 5000,
      sort_by: 'sip_xirr_5y',
      order: 'desc',
      limit: 5,
      offset: 0,
      board: 'mainboard',
    });
    const out = new URLSearchParams(qs);
    expect(out.get('sector')).toBe('Information Technology');
    expect(out.get('market_cap_tier')).toBe('Large');
    expect(out.get('min_market_cap')).toBe('1000');
    expect(out.get('min_avg_volume')).toBe('50000');
    expect(out.get('max_price')).toBe('5000');
    expect(out.get('sort_by')).toBe('sip_xirr_5y');
    expect(out.get('limit')).toBe('5');
  });

  it('rejects invalid bounds and enum values', () => {
    expect(parseStockSipParams(new URLSearchParams('limit=501')).ok).toBe(false);
    expect(parseStockSipParams(new URLSearchParams('offset=-1')).ok).toBe(false);
    expect(parseStockSipParams(new URLSearchParams('max_price=0')).ok).toBe(false);
    expect(parseStockSipParams(new URLSearchParams('min_market_cap=-5')).ok).toBe(false);
    expect(parseStockSipParams(new URLSearchParams('market_cap_tier=Nano')).ok).toBe(false);
    expect(parseStockSipParams(new URLSearchParams('tenure=7Y')).ok).toBe(false);
    expect(parseStockSipParams(new URLSearchParams('sort_by=bad_col')).ok).toBe(false);
    expect(parseStockSipParams(new URLSearchParams('board=nyse')).ok).toBe(false);
  });

  it('maps tenures to xirr and corpus columns cleanly', () => {
    expect(xirrFieldForTenure('1Y')).toBe('sip_xirr_1y');
    expect(xirrFieldForTenure('3Y')).toBe('sip_xirr_3y');
    expect(xirrFieldForTenure('5Y')).toBe('sip_xirr_5y');
    expect(xirrFieldForTenure('10Y')).toBe('sip_xirr_10y');
    expect(corpusFieldForTenure('3Y')).toBe('corpus_3y');
    expect(corpusFieldForTenure('5Y')).toBe('corpus_5y');
    expect(corpusFieldForTenure('10Y')).toBe('corpus_10y');
  });

  it('formats compact Indian rupees for dashboard cards', () => {
    expect(formatCompactInr(null)).toBe('—');
    expect(formatCompactInr(462000)).toBe('₹4.62L');
    expect(formatCompactInr(1520000)).toBe('₹15.20L');
    expect(formatCompactInr(85000)).toBe('₹85,000');
  });
});
