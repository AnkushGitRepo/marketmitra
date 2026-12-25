import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ getCompanyStrict: vi.fn() }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ getCompanyStrict: h.getCompanyStrict }));
vi.mock('@/lib/dashboard/yahooQuote', () => ({ TRACKED_INDEX_NAMES: ['SENSEX'] }));

const { isListedSymbol } = await import('./listedSymbol');

beforeEach(() => {
  h.getCompanyStrict.mockReset();
});

describe('isListedSymbol', () => {
  it('accepts a known company and a tracked index', async () => {
    h.getCompanyStrict.mockResolvedValue({ symbol: 'TCS' });
    expect(await isListedSymbol('TCS')).toBe(true);
    expect(await isListedSymbol('SENSEX')).toBe(true);
  });

  it('refuses a symbol the data service does not know', async () => {
    h.getCompanyStrict.mockResolvedValue(null);
    expect(await isListedSymbol('AAAA1')).toBe(false);
  });

  it('lets the request through when the service cannot be asked', async () => {
    h.getCompanyStrict.mockRejectedValue(new Error('down'));
    expect(await isListedSymbol('TCS')).toBe(true);
  });
});
