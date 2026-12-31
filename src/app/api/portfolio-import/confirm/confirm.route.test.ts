import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Holding } from '@/lib/holdings';

const m = vi.hoisted(() => ({
  getCurrentUserId: vi.fn<() => Promise<string | null>>(),
  createHolding: vi.fn(),
  changeHolding: vi.fn(),
  listHoldings: vi.fn<(userId: string) => Promise<unknown[]>>(),
  scheduleHoldingsResync: vi.fn(),
  logEvent: vi.fn(async () => {}),
}));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: m.getCurrentUserId }));
vi.mock('@/lib/holdings', () => ({ listHoldings: m.listHoldings }));
vi.mock('@/lib/holdingCommands', () => ({ createHolding: m.createHolding, changeHolding: m.changeHolding, scheduleHoldingsResync: m.scheduleHoldingsResync }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: m.logEvent }));

const { POST } = await import('./route');
const { DuplicateHoldingError } = await import('@/lib/holdingErrors');

const post = (body: unknown) =>
  POST(new Request('http://localhost/api/portfolio-import/confirm', { method: 'POST', body: JSON.stringify(body) }));

const holding = (over: Partial<Holding> = {}): Holding => ({
  id: 'h1',
  userId: 'u1',
  symbol: 'TCS',
  quantity: 10,
  avgPrice: 3200,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

const change = (symbol: string, over: Record<string, unknown> = {}) => ({
  matchedSymbol: symbol,
  action: 'create',
  existingHoldingId: null,
  after: { quantity: 10, avgPrice: 3200 },
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.getCurrentUserId.mockResolvedValue('u1');
  m.listHoldings.mockResolvedValue([]);
});

describe('POST /api/portfolio-import/confirm', () => {
  it('requires authentication, in the standard envelope', async () => {
    m.getCurrentUserId.mockResolvedValue(null);
    const res = await post({ changes: [change('TCS')] });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ success: false });
  });

  it('rejects an empty body, a non-ticker symbol and numbers that would overflow', async () => {
    for (const body of [
      { changes: [] },
      { changes: [change('TC S!')] },
      { changes: [change('TCS', { after: { quantity: 1e300, avgPrice: 1 } })] },
    ]) {
      const res = await post(body);
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ success: false });
    }
    expect(m.createHolding).not.toHaveBeenCalled();
  });

  it('creates a holding that is not held yet, with one resync for the batch', async () => {
    m.createHolding.mockResolvedValue(holding());
    const res = await post({ changes: [change('tcs'), change('INFY')] });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ succeeded: 2, failedSymbols: [], lotsStaleSymbols: [] });
    expect(m.createHolding).toHaveBeenCalledWith('u1', { symbol: 'TCS', quantity: 10, avgPrice: 3200 }, { resync: false });
    expect(m.scheduleHoldingsResync).toHaveBeenCalledTimes(1);
  });

  it('updates, instead of duplicating, when the symbol is already held, even if the client says create', async () => {
    m.listHoldings.mockResolvedValue([holding({ id: 'h1', symbol: 'TCS' })]);
    m.changeHolding.mockResolvedValue(holding({ quantity: 15 }));
    const res = await post({ changes: [change('TCS', { after: { quantity: 15, avgPrice: 3300 } })] });
    expect((await res.json()).data).toEqual({ succeeded: 1, failedSymbols: [], lotsStaleSymbols: [] });
    expect(m.changeHolding).toHaveBeenCalledWith('u1', 'h1', { quantity: 15, avgPrice: 3300 }, { resync: false });
    expect(m.createHolding).not.toHaveBeenCalled();
  });

  it('names the holdings whose saved lots no longer add up', async () => {
    m.listHoldings.mockResolvedValue([holding({ id: 'h1', symbol: 'TCS' })]);
    m.changeHolding.mockResolvedValue({ ...holding({ quantity: 15 }), lotsStale: true });
    const res = await post({ changes: [change('TCS', { after: { quantity: 15, avgPrice: 3300 } })] });
    expect((await res.json()).data.lotsStaleSymbols).toEqual(['TCS']);
  });

  it('ignores a stale or tampered holding id: the target is found by symbol, so another stock is never overwritten', async () => {
    m.listHoldings.mockResolvedValue([holding({ id: 'h1', symbol: 'TCS' }), holding({ id: 'h2', symbol: 'INFY' })]);
    m.changeHolding.mockResolvedValue(holding());
    await post({ changes: [change('TCS', { action: 'update', existingHoldingId: 'h2' })] });
    expect(m.changeHolding).toHaveBeenCalledWith('u1', 'h1', { quantity: 10, avgPrice: 3200 }, { resync: false });
  });

  it('adds two rows for the same new symbol together, so the second does not replace the first', async () => {
    m.createHolding.mockResolvedValue(holding({ id: 'new1', symbol: 'INFY' }));
    const res = await post({
      changes: [change('INFY', { after: { quantity: 4, avgPrice: 1000 } }), change('INFY', { after: { quantity: 12, avgPrice: 2000 } })],
    });
    expect((await res.json()).data).toEqual({ succeeded: 1, failedSymbols: [], lotsStaleSymbols: [] });
    expect(m.createHolding).toHaveBeenCalledWith('u1', { symbol: 'INFY', quantity: 16, avgPrice: 1750 }, { resync: false });
    expect(m.changeHolding).not.toHaveBeenCalled();
  });

  it('updates the holding another request added in the meantime, as for one already held', async () => {
    m.listHoldings.mockResolvedValueOnce([]).mockResolvedValueOnce([holding({ id: 'h9', symbol: 'TCS' })]);
    m.createHolding.mockRejectedValue(new DuplicateHoldingError('TCS'));
    m.changeHolding.mockResolvedValue(holding({ id: 'h9' }));
    const res = await post({ changes: [change('TCS')] });
    expect((await res.json()).data).toEqual({ succeeded: 1, failedSymbols: [], lotsStaleSymbols: [] });
    expect(m.changeHolding).toHaveBeenCalledWith('u1', 'h9', { quantity: 10, avgPrice: 3200 }, { resync: false });
  });

  it('reports a failed symbol, logs why, and keeps going with the rest', async () => {
    m.createHolding.mockResolvedValueOnce(holding({ symbol: 'TCS' })).mockRejectedValueOnce(new Error('db down'));
    const res = await post({ changes: [change('TCS'), change('INFY')] });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ succeeded: 1, failedSymbols: ['INFY'], lotsStaleSymbols: [] });
    expect(m.logEvent).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', source: 'portfolio-import', meta: expect.objectContaining({ symbol: 'INFY' }) }));
  });

  it('answers success: false when nothing could be saved, so the screen does not say "Added"', async () => {
    m.createHolding.mockRejectedValue(new Error('db down'));
    const res = await post({ changes: [change('TCS')] });
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ success: false, data: { succeeded: 0, failedSymbols: ['TCS'] } });
    expect(m.scheduleHoldingsResync).not.toHaveBeenCalled();
  });
});
