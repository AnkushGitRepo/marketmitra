import { describe, expect, it } from 'vitest';
import { coverageText, priceDateNote, staleFeedMessage } from './freshness';

const LATEST = '2026-12-30T11:00:00Z';

describe('priceDateNote', () => {
  it('is empty for a price from the latest run, including one written minutes earlier', () => {
    expect(priceDateNote({ current_price: 10, quote_updated_at: LATEST }, LATEST)).toBeNull();
    expect(priceDateNote({ current_price: 10, quote_updated_at: '2026-12-30T10:55:00Z' }, LATEST)).toBeNull();
  });

  it("dates a price the latest run missed, even when yesterday's run set it", () => {
    expect(priceDateNote({ current_price: 10, quote_updated_at: '2026-12-29T11:00:00Z' }, LATEST)).toBe('as of 29 Dec 2026');
  });

  it('dates an older price', () => {
    expect(priceDateNote({ current_price: 10, quote_updated_at: '2026-12-12T11:00:00Z' }, LATEST)).toBe('as of 12 Dec 2026');
  });

  it('dates a price that only the company-page scrape ever set', () => {
    expect(priceDateNote({ current_price: 10, quote_updated_at: null, fundamentals_updated_at: '2026-12-01T20:30:00Z' }, LATEST)).toBe('as of 2 Dec 2026');
  });

  it('says nothing without a price or a date to compare', () => {
    expect(priceDateNote({ current_price: null, quote_updated_at: '2026-12-12T11:00:00Z' }, LATEST)).toBeNull();
    expect(priceDateNote({ current_price: 10 }, LATEST)).toBeNull();
    expect(priceDateNote({ current_price: 10, quote_updated_at: '2026-12-12T11:00:00Z' }, null)).toBeNull();
  });
});

describe('staleFeedMessage', () => {
  it('stays quiet over a long weekend', () => {
    expect(staleFeedMessage(LATEST, new Date('2027-01-03T10:00:00Z'))).toBeNull();
    expect(staleFeedMessage(null, new Date('2027-01-03T12:00:00Z'))).toBeNull();
  });

  it('warns when the daily update has not run for more than four days', () => {
    expect(staleFeedMessage(LATEST, new Date('2027-01-04T12:00:00Z'))).toContain('30 Dec 2026');
  });
});

describe('coverageText', () => {
  const stats = { universe: 2600, with_quotes: 2500, with_fundamentals: 2000, quotes_updated_at: LATEST, fundamentals_updated_at: LATEST };

  it('says how many companies the latest price run covered and how old the oldest fundamentals are', () => {
    const text = coverageText({ ...stats, quotes_current: 2310, fundamentals_oldest_at: '2026-11-20T20:30:00Z' });
    expect(text.prices).toBe('Prices refreshed 30 Dec 2026 for 2,310 of 2,600 companies.');
    expect(text.fundamentals).toContain('2,000 of 2,600');
    expect(text.fundamentals).toContain('oldest of them from 21 Nov 2026');
  });

  it('leaves out what an older data service does not send', () => {
    const text = coverageText(stats);
    expect(text.prices).toBe('Prices refreshed 30 Dec 2026.');
    expect(text.fundamentals).not.toContain('oldest');
  });
});
