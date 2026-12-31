import { describe, expect, it } from 'vitest';
import type { Ipo } from '@/lib/dashboard/iposApi';
import { buildDigestInput, indexFigure, indiaDay, ipoLines, moversFrom } from './digest';

const quote = (symbol: string, price: number, pct: number, name = `${symbol} Ltd`) => ({
  symbol: `${symbol}.NS`,
  shortName: name,
  regularMarketPrice: price,
  regularMarketChangePercent: pct,
});
const index = (symbol: string, price: number, pct: number, time = new Date('2026-12-22T10:00:00Z')) => ({ symbol, regularMarketPrice: price, regularMarketChangePercent: pct, regularMarketTime: time });

describe('indexFigure', () => {
  it('writes the level with Indian grouping and the change in words', () => {
    expect(indexFigure(index('^NSEI', 81106.65, 0.4213))).toEqual({ value: '81,106.65', change: 'up 0.42%', dir: 'gain' });
    expect(indexFigure(index('^BSESN', 25000, -1.5))).toEqual({ value: '25,000.00', change: 'down 1.50%', dir: 'loss' });
    expect(indexFigure(index('^X', 100, 0))).toEqual({ value: '100.00', change: 'unchanged', dir: 'neutral' });
  });

  it('is null without a price, never a made-up level', () => {
    expect(indexFigure({ symbol: '^NSEI' })).toBeNull();
    expect(indexFigure(undefined)).toBeNull();
  });
});

describe('moversFrom', () => {
  const quotes = [quote('AAA', 100, 3.2), quote('BBB', 200, -2.1), quote('CCC', 300, 0.4), quote('DDD', 50, -4.5), quote('EEE', 70, 1.1), quote('FFF', 80, 2.2), quote('GGG', 90, -0.2)];

  it('takes the three biggest gainers and losers, best and worst first', () => {
    const { gainers, losers } = moversFrom(quotes);
    expect(gainers.map((g) => g.ticker)).toEqual(['AAA', 'FFF', 'EEE']);
    expect(losers.map((l) => l.ticker)).toEqual(['DDD', 'BBB', 'GGG']);
  });

  it('formats price and signed change with a glyph', () => {
    const { gainers, losers } = moversFrom(quotes);
    expect(gainers[0]).toEqual({ ticker: 'AAA', name: 'AAA Ltd', price: '₹100.00', changeText: '▲ +3.20%' });
    expect(losers[0].changeText).toBe('▼ −4.50%');
  });

  it('never lists a flat or missing stock as a gainer or loser', () => {
    const { gainers, losers } = moversFrom([quote('FLAT', 10, 0), { symbol: 'NOPE.NS' }]);
    expect(gainers).toEqual([]);
    expect(losers).toEqual([]);
  });
});

describe('ipoLines', () => {
  const ipo = (over: Partial<Ipo>): Ipo => ({ slug: 's', name: 'Sample Foods', source_url: null, category: 'mainboard', status: 'open', price: 76, ipo_size_cr: null, lot_size: null, rating: null, subscription_times: null, anchor: null, gmp: null, gmp_pct: null, gmp_low: null, gmp_high: null, gmp_updated_at: null, open_date: '2026-12-22', close_date: '2026-12-24', allotment_date: null, listing_date: null, source_tier: 't', fetched_at: '2026-12-22', ...over });

  it('lists only open IPOs, with dates and type', () => {
    const lines = ipoLines([ipo({}), ipo({ name: 'Later', status: 'upcoming' }), ipo({ name: 'Small Co', category: 'sme', price: null })]);
    expect(lines).toEqual([
      { name: 'Sample Foods', dates: '22 Dec – 24 Dec', priceBand: '₹76 a share', ipoType: 'Mainboard' },
      { name: 'Small Co', dates: '22 Dec – 24 Dec', priceBand: 'Price not announced', ipoType: 'SME' },
    ]);
  });

  it('shows at most three', () => {
    expect(ipoLines(Array.from({ length: 6 }, (_, i) => ipo({ name: `I${i}` })))).toHaveLength(3);
  });
});

describe('buildDigestInput', () => {
  const quotes = [index('^NSEI', 81106.65, 0.42), index('^BSESN', 80000, 0.3), index('^NSEBANK', 55000, -0.2), index('^INDIAVIX', 13.2, 3.1)];
  const base = { indexQuotes: quotes, stockQuotes: [quote('AAA', 100, 3.2), quote('DDD', 50, -4.5)], ipos: [], now: new Date('2026-12-23T02:30:00Z'), appUrl: 'https://app.example', firstName: 'Priya', unsubscribeUrl: 'u', contactLine: 'c' };

  it('is null when the headline index has no data: no empty digest', () => {
    expect(buildDigestInput({ ...base, indexQuotes: [] })).toBeNull();
  });

  it('fills the figures, labels the date in IST and says what moved in one rule-written sentence', () => {
    const input = buildDigestInput(base)!;
    expect(input.period).toBe('Daily');
    expect(input.dateLabel).toBe('Wed, 23 Dec');
    expect(input.nifty50.change).toBe('up 0.42%');
    expect(input.vix.dir).toBe('neutral');
    expect(input.mitraSummary).toContain('NIFTY 50');
    expect(input.mitraSummary).toContain('AAA');
    expect(input.mitraSummary).toContain('DDD');
    expect(input.firstName).toBe('Priya');
  });

  it('names no clock time when the index came without one (#1053)', () => {
    const untimed = { symbol: '^NSEI', regularMarketPrice: 81106.65, regularMarketChangePercent: 0.42 };
    expect(buildDigestInput({ ...base, indexQuotes: [untimed] })!.dataAsOf).toBe('the last update received');
    expect(buildDigestInput(base)!.dataAsOf).toBe('3:30 PM IST');
  });

  it('falls back to a dash for an index it could not read rather than skipping the email', () => {
    const input = buildDigestInput({ ...base, indexQuotes: [index('^NSEI', 81106.65, 0.42)] })!;
    expect(input.sensex.value).toBe('—');
    expect(input.sensex.dir).toBe('neutral');
  });
});

describe('indiaDay', () => {
  it('is the calendar day in India, not in UTC', () => {
    expect(indiaDay(new Date('2026-12-22T20:00:00Z'))).toEqual({ key: '2026-12-23', weekday: 3 });
    expect(indiaDay(new Date('2026-12-26T10:00:00Z'))).toEqual({ key: '2026-12-26', weekday: 6 });
  });
});
