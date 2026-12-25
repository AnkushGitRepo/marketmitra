import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Outside a Server Component render React's cache() passes straight through, so stand in for one request's memo here.
vi.mock('react', () => ({
  cache: <A extends unknown[], R>(fn: (...args: A) => R) => {
    const seen = new Map<string, R>();
    return (...args: A): R => {
      const key = JSON.stringify(args);
      if (!seen.has(key)) seen.set(key, fn(...args));
      return seen.get(key) as R;
    };
  },
}));

const { getCompany, getPrices } = await import('./fundamentalsApi');

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) }) as Response));
});
afterEach(() => vi.unstubAllGlobals());

describe('reads repeated within one request (#680)', () => {
  it('asks the data service once for the same company or price range', async () => {
    await Promise.all([getCompany('TCS'), getCompany('TCS'), getPrices('TCS', '5y'), getPrices('TCS', '5y')]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps different symbols and ranges apart', async () => {
    await Promise.all([getCompany('INFY'), getPrices('INFY', '1mo'), getPrices('INFY', '1y')]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
