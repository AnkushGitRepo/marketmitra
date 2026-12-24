import { beforeEach, describe, expect, it, vi } from 'vitest';

const chart = vi.fn();
vi.mock('yahoo-finance2', () => ({
  default: class {
    chart = chart;
  },
}));

const { toDailyCloses } = await import('./sipHistory');

// The per-process caches live in the module, so each case loads a fresh copy.
const loadFetch = async () => (await import('./sipHistory')).fetchStockSipHistory;

const series = (close: number) => ({ quotes: [{ date: new Date('2026-01-01T09:15:00Z'), close }] });

describe('toDailyCloses', () => {
  it('filters invalid closes, deduplicates by date (last wins), and sorts oldest first', () => {
    const out = toDailyCloses([
      { date: new Date('2026-01-03T09:15:00Z'), close: 110 },
      { date: new Date('2026-01-01T09:15:00Z'), close: 100 },
      { date: new Date('2026-01-02T09:15:00Z'), close: null },
      { date: new Date('2026-01-02T09:15:00Z'), close: -5 },
      { date: new Date('2026-01-01T15:30:00Z'), close: 102 },
    ]);
    expect(out).toEqual([
      { date: '2026-01-01', close: 102 },
      { date: '2026-01-03', close: 110 },
    ]);
  });
});

describe('fetchStockSipHistory', () => {
  beforeEach(() => {
    chart.mockReset();
    vi.resetModules();
  });

  it('falls through to the SME series when the plain listing throws', async () => {
    chart.mockImplementation(async (symbol: string) => {
      if (symbol === 'ABCSME.NS') throw new Error('No data found');
      if (symbol === 'ABCSME-SM.NS') return series(50);
      if (symbol === '^NSEI') return series(20000);
      return { quotes: [] };
    });
    const out = await (await loadFetch())('ABCSME');
    expect(out.resolvedSymbol).toBe('ABCSME-SM.NS');
    expect(out.points).toHaveLength(1);
  });

  it('does not remember a failed benchmark fetch, so the next call tries again', async () => {
    let benchCalls = 0;
    chart.mockImplementation(async (symbol: string) => {
      if (symbol === '^NSEI') {
        benchCalls += 1;
        if (benchCalls === 1) throw new Error('rate limited');
        return series(20000);
      }
      return series(100);
    });
    const fetchHistory = await loadFetch();
    expect((await fetchHistory('ONE')).benchmark).toEqual([]);
    expect((await fetchHistory('TWO')).benchmark).toHaveLength(1);
  });
});
