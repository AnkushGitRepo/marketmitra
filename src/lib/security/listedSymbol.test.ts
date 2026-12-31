import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ getCompanyStrict: vi.fn() }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ getCompanyStrict: h.getCompanyStrict }));
vi.mock('@/lib/dashboard/yahooQuote', () => ({ TRACKED_INDEX_NAMES: ['SENSEX'] }));

const { isListedSymbol, LOOKUP_TIMEOUT_MS } = await import('./listedSymbol');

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

  it('refuses text that cannot be a symbol, without asking (#1016)', async () => {
    h.getCompanyStrict.mockRejectedValue(new Error('422'));
    for (const text of ['NOT A SYMBOL', '../x', '^NSEI', 'A'.repeat(31), '']) expect(await isListedSymbol(text)).toBe(false);
    expect(h.getCompanyStrict).not.toHaveBeenCalled();
  });

  it('lets the request through when the service cannot be asked', async () => {
    h.getCompanyStrict.mockRejectedValue(new Error('down'));
    expect(await isListedSymbol('TCS')).toBe(true);
  });

  it('does not wait long for a slow service, and lets the request through', async () => {
    vi.useFakeTimers();
    h.getCompanyStrict.mockReturnValue(new Promise(() => undefined));
    const result = isListedSymbol('TCS');
    await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS);
    expect(await result).toBe(true);
    vi.useRealTimers();
  });
});
