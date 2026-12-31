import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ isListedSymbol: vi.fn(), getQuotesWithStatus: vi.fn() }));
vi.mock('@/lib/security/listedSymbol', () => ({ isListedSymbol: h.isListedSymbol }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ getQuotesWithStatus: h.getQuotesWithStatus }));
vi.mock('@/lib/dashboard/yahooQuote', () => ({ TRACKED_INDEX_NAMES: ['NIFTY 50'] }));

const { isAlertableSymbol } = await import('./symbolCheck');

const quotes = (symbols: string[], fallbackFailed = false) => ({ quotes: symbols.map((symbol) => ({ symbol })), fallbackFailed });

beforeEach(() => {
  h.isListedSymbol.mockReset().mockResolvedValue(false);
  h.getQuotesWithStatus.mockReset().mockResolvedValue(quotes([]));
});

describe('isAlertableSymbol (#1010)', () => {
  it('accepts a tracked index without asking anyone', async () => {
    expect(await isAlertableSymbol('NIFTY 50')).toBe(true);
    expect(h.isListedSymbol).not.toHaveBeenCalled();
  });

  it('accepts a listed company, or any symbol while the data service cannot be asked, without a quote', async () => {
    h.isListedSymbol.mockResolvedValue(true);
    expect(await isAlertableSymbol('TCS')).toBe(true);
    expect(h.getQuotesWithStatus).not.toHaveBeenCalled();
  });

  it('accepts a symbol outside the company list that has a live price, such as an ETF', async () => {
    h.getQuotesWithStatus.mockResolvedValue(quotes(['NIFTYBEES']));
    expect(await isAlertableSymbol('NIFTYBEES')).toBe(true);
  });

  it('refuses a symbol with no company and no price', async () => {
    expect(await isAlertableSymbol('NSE')).toBe(false);
  });

  it('accepts when the price could not be checked', async () => {
    h.getQuotesWithStatus.mockResolvedValue(quotes([], true));
    expect(await isAlertableSymbol('NSE')).toBe(true);
    h.getQuotesWithStatus.mockRejectedValue(new Error('down'));
    expect(await isAlertableSymbol('NSE')).toBe(true);
  });

  it('refuses text that cannot be a symbol: an unknown name with spaces, or a Yahoo ticker', async () => {
    h.isListedSymbol.mockResolvedValue(true);
    expect(await isAlertableSymbol('NOT AN INDEX')).toBe(false);
    expect(await isAlertableSymbol('^NSEI')).toBe(false);
  });
});
