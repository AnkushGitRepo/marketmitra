import { describe, expect, it } from 'vitest';
import { entryKey } from './board';
import { convictionInputSchema } from './schema';
import { ipoAlertNote, ipoBoardLine, ipoBoardTrigger } from './ipoEntry';

describe('an IPO entry in the input schema', () => {
  const slug = 'social-worth-technologies-ipo';

  it('keeps the slug as it is: lower case, longer than a stock symbol', () => {
    const long = `${'a'.repeat(60)}-ipo`;
    expect(convictionInputSchema.parse({ kind: 'ipo', symbol: slug }).symbol).toBe(slug);
    expect(convictionInputSchema.parse({ kind: 'ipo', symbol: long }).symbol).toBe(long);
  });

  it('lower-cases a slug typed in capitals so the alert can match it', () => {
    expect(convictionInputSchema.parse({ kind: 'ipo', symbol: 'Social-Worth-IPO' }).symbol).toBe('social-worth-ipo');
  });

  it('rejects a slug with characters that cannot be in one, or one that is too long', () => {
    expect(convictionInputSchema.safeParse({ kind: 'ipo', symbol: 'a b' }).success).toBe(false);
    expect(convictionInputSchema.safeParse({ kind: 'ipo', symbol: '../x' }).success).toBe(false);
    expect(convictionInputSchema.safeParse({ kind: 'ipo', symbol: 'a'.repeat(161) }).success).toBe(false);
  });

  it('has no price target and no P/E level', () => {
    expect(convictionInputSchema.safeParse({ kind: 'ipo', symbol: slug, targetPrice: 100 }).success).toBe(false);
    expect(convictionInputSchema.safeParse({ kind: 'ipo', symbol: slug, maxPe: 20 }).success).toBe(false);
  });

  it('still upper-cases and caps a stock symbol, whatever kind allows longer', () => {
    expect(convictionInputSchema.parse({ symbol: 'tcs' }).symbol).toBe('TCS');
    expect(convictionInputSchema.safeParse({ symbol: 'A'.repeat(31) }).success).toBe(false);
    expect(convictionInputSchema.safeParse({ kind: 'fund', symbol: '1'.repeat(31) }).success).toBe(false);
  });
});

describe('ipoBoardTrigger', () => {
  it('watches for the next date that is still ahead', () => {
    expect(ipoBoardTrigger('upcoming')).toBe('opens');
    expect(ipoBoardTrigger('open')).toBe('last_day');
    expect(ipoBoardTrigger('closed')).toBe('allotment_listing');
  });

  it('sets no alert once it has listed', () => {
    expect(ipoBoardTrigger('listed')).toBeNull();
  });
});

describe('board keys and notes for IPOs', () => {
  it('keys an IPO apart from a stock or a fund of the same text', () => {
    expect(entryKey({ kind: 'ipo', symbol: 'abc' })).toBe('ipo:abc');
    expect(entryKey({ kind: 'ipo', symbol: 'abc' })).not.toBe(entryKey({ symbol: 'abc' }));
  });

  it('writes a note the alerts page files as a conviction alert', () => {
    expect(ipoAlertNote('Acme Ltd', 'opens')).toMatch(/^Conviction target: Acme Ltd IPO opens/);
    expect(ipoAlertNote('Acme Ltd', 'last_day')).toContain('last day');
    expect(ipoAlertNote('Acme Ltd', 'allotment_listing')).toContain('allotment');
  });
});

describe('ipoBoardLine', () => {
  const base = { open_date: '2026-12-15', close_date: '2026-12-17', allotment_date: '2026-12-18', listing_date: '2026-12-22' };

  it('names the date that matters for each status', () => {
    expect(ipoBoardLine({ ...base, status: 'upcoming' })).toBe('IPO · Upcoming · opens 15 Dec');
    expect(ipoBoardLine({ ...base, status: 'open' })).toBe('IPO · Open now · last day to apply 17 Dec');
    expect(ipoBoardLine({ ...base, status: 'closed' })).toBe('IPO · Closed · allotment 18 Dec, listing 22 Dec');
    expect(ipoBoardLine({ ...base, status: 'listed' })).toBe('IPO · Listed · listed 22 Dec');
  });

  it('says so when a date is not announced or the IPO is off the list', () => {
    expect(ipoBoardLine({ ...base, status: 'upcoming', open_date: null })).toContain('not announced');
    expect(ipoBoardLine(undefined)).toBe('IPO · no longer on the IPO list');
  });
});
