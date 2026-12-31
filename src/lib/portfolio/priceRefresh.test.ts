import { describe, expect, it, vi } from 'vitest';
import { queueAfter, refreshPriceHistory, type RefreshOutcome, type RefreshRun } from './priceRefresh';

/** A clock that only moves when something sleeps or a refresh takes time. */
function harness(symbols: string[], refresh: (symbol: string) => Promise<RefreshOutcome> = async () => 'refreshed') {
  let clock = 0;
  let cursor: string | null = null;
  const starts: { symbol: string; at: number }[] = [];
  const run: RefreshRun = {
    symbols,
    cursor: null,
    budgetMs: 10_000,
    startGapMs: 1000,
    concurrency: 2,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    refresh: async (symbol) => {
      starts.push({ symbol, at: clock });
      return refresh(symbol);
    },
  };
  return {
    starts,
    go: async (over: Partial<RefreshRun> = {}) => {
      const result = await refreshPriceHistory({ ...run, cursor, ...over });
      cursor = result.cursor;
      return result;
    },
  };
}

const many = (n: number) => Array.from({ length: n }, (_, i) => `S${String(i).padStart(3, '0')}`);

describe('queueAfter', () => {
  it('drops repeats, sorts, and starts after the cursor, wrapping round', () => {
    expect(queueAfter(['TCS', 'INFY', 'TCS', 'WIPRO'], 'INFY')).toEqual(['TCS', 'WIPRO', 'INFY']);
    expect(queueAfter(['B', 'A'], null)).toEqual(['A', 'B']);
    expect(queueAfter(['B', 'A'], 'Z')).toEqual(['A', 'B']);
  });

  it('leaves the input as it was', () => {
    const input = ['B', 'A'];
    queueAfter(input, null);
    expect(input).toEqual(['B', 'A']);
  });
});

describe('refreshPriceHistory', () => {
  it('asks once for each symbol, never closer together than the start gap', async () => {
    const h = harness(['B', 'A', 'B', 'C']);
    const result = await h.go();
    expect(h.starts.map((s) => s.symbol)).toEqual(['A', 'B', 'C']);
    expect(h.starts.every((s, i) => i === 0 || s.at - h.starts[i - 1].at >= 1000)).toBe(true);
    expect(result.counts).toEqual({ held: 3, refreshed: 3, notUpdated: 0, unknown: 0, failed: 0, remaining: 0 });
    expect(result.rateLimited).toBe(false);
  });

  it('keeps no more than the allowed number in flight', async () => {
    let open = 0;
    let most = 0;
    const h = harness(many(8), async () => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, 0));
      open -= 1;
      return 'refreshed';
    });
    await h.go({ startGapMs: 0 });
    expect(most).toBe(2);
  });

  it('starts nothing after the time budget and takes up the rest next run', async () => {
    const h = harness(many(15));
    const first = await h.go();
    expect(first.counts).toMatchObject({ held: 15, refreshed: 10, remaining: 5 });
    expect(first.cursor).toBe('S009');
    h.starts.length = 0;
    await h.go({ now: () => 0, sleep: async () => undefined });
    expect(h.starts.map((s) => s.symbol).slice(0, 6)).toEqual(['S010', 'S011', 'S012', 'S013', 'S014', 'S000']);
  });

  it('counts each kind of answer, and one failure does not stop the others', async () => {
    const answers: Record<string, RefreshOutcome> = { A: 'refreshed', B: 'not-updated', C: 'unknown' };
    const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = harness(['A', 'B', 'C', 'D'], async (symbol) => {
      if (symbol === 'D') throw new Error('HTTP 500');
      return answers[symbol];
    });
    const result = await h.go();
    expect(result.counts).toEqual({ held: 4, refreshed: 1, notUpdated: 1, unknown: 1, failed: 1, remaining: 0 });
    expect(JSON.stringify(log.mock.calls)).not.toContain('"D"');
    log.mockRestore();
  });

  it('stops when the data service says it is rate limited, and retries from that symbol', async () => {
    const h = harness(many(10), async (symbol) => (symbol === 'S002' ? 'rate-limited' : 'refreshed'));
    const result = await h.go({ concurrency: 1 });
    expect(result.rateLimited).toBe(true);
    expect(h.starts).toHaveLength(3);
    expect(result.cursor).toBe('S001');
    expect(result.counts).toMatchObject({ refreshed: 2, remaining: 8 });
  });

  it('keeps the old cursor when nothing could be done, and copes with nothing held', async () => {
    const limited = harness(['A'], async () => 'rate-limited');
    expect((await limited.go({ cursor: 'Q' })).cursor).toBe('Q');
    const empty = await harness([]).go();
    expect(empty.counts).toMatchObject({ held: 0, remaining: 0 });
    expect(empty.cursor).toBeNull();
  });
});
