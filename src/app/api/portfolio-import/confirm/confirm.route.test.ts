import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Holding } from '@/lib/holdings';

const m = vi.hoisted(() => ({
  getCurrentUserId: vi.fn<() => Promise<string | null>>(),
  addHolding: vi.fn(),
  updateHolding: vi.fn(),
  listHoldings: vi.fn<(userId: string) => Promise<unknown[]>>(),
  createGuardrailAlertsForHolding: vi.fn(async () => []),
  resyncUserHoldings: vi.fn(async () => {}),
  autoSpawnForHolding: vi.fn(async () => {}),
  logEvent: vi.fn(async () => {}),
}));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: m.getCurrentUserId }));
vi.mock('@/lib/holdings', () => ({ addHolding: m.addHolding, updateHolding: m.updateHolding, listHoldings: m.listHoldings }));
vi.mock('@/lib/alerts/guardrails', () => ({ createGuardrailAlertsForHolding: m.createGuardrailAlertsForHolding }));
vi.mock('@/lib/rag/userSync', () => ({ resyncUserHoldings: m.resyncUserHoldings }));
vi.mock('@/lib/analysts/spawn', () => ({ autoSpawnForHolding: m.autoSpawnForHolding }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: m.logEvent }));

const { POST } = await import('./route');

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
    expect(m.addHolding).not.toHaveBeenCalled();
  });

  it('creates a holding that is not held yet, with guardrails, and runs the same side effects as a manual add', async () => {
    m.addHolding.mockResolvedValue(holding());
    const res = await post({ changes: [change('tcs')] });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ succeeded: 1, failedSymbols: [] });
    expect(m.addHolding).toHaveBeenCalledWith('u1', { symbol: 'TCS', quantity: 10, avgPrice: 3200 }, { beforeSnapshot: expect.any(Function) });
    const { beforeSnapshot } = m.addHolding.mock.calls[0][2] as { beforeSnapshot: (s: string) => Promise<unknown> };
    await beforeSnapshot('TCS');
    expect(m.createGuardrailAlertsForHolding).toHaveBeenCalledWith('u1', 'TCS');
    expect(m.autoSpawnForHolding).toHaveBeenCalledWith('u1', 'TCS');
    expect(m.resyncUserHoldings).toHaveBeenCalledTimes(1);
  });

  it('updates, instead of duplicating, when the symbol is already held, even if the client says create', async () => {
    m.listHoldings.mockResolvedValue([holding({ id: 'h1', symbol: 'TCS' })]);
    m.updateHolding.mockResolvedValue(holding({ quantity: 15 }));
    const res = await post({ changes: [change('TCS', { after: { quantity: 15, avgPrice: 3300 } })] });
    expect((await res.json()).data).toEqual({ succeeded: 1, failedSymbols: [] });
    expect(m.updateHolding).toHaveBeenCalledWith('u1', 'h1', { quantity: 15, avgPrice: 3300 });
    expect(m.addHolding).not.toHaveBeenCalled();
    expect(m.createGuardrailAlertsForHolding).not.toHaveBeenCalled();
    expect(m.autoSpawnForHolding).not.toHaveBeenCalled();
  });

  it('ignores a stale or tampered holding id: the target is found by symbol, so another stock is never overwritten', async () => {
    m.listHoldings.mockResolvedValue([holding({ id: 'h1', symbol: 'TCS' }), holding({ id: 'h2', symbol: 'INFY' })]);
    m.updateHolding.mockResolvedValue(holding());
    await post({ changes: [change('TCS', { action: 'update', existingHoldingId: 'h2' })] });
    expect(m.updateHolding).toHaveBeenCalledWith('u1', 'h1', { quantity: 10, avgPrice: 3200 });
  });

  it('adds two rows for the same new symbol together, so the second does not replace the first', async () => {
    m.addHolding.mockResolvedValue(holding({ id: 'new1', symbol: 'INFY' }));
    const res = await post({
      changes: [change('INFY', { after: { quantity: 4, avgPrice: 1000 } }), change('INFY', { after: { quantity: 12, avgPrice: 2000 } })],
    });
    expect((await res.json()).data).toEqual({ succeeded: 1, failedSymbols: [] });
    expect(m.addHolding).toHaveBeenCalledWith('u1', { symbol: 'INFY', quantity: 16, avgPrice: 1750 }, expect.anything());
    expect(m.updateHolding).not.toHaveBeenCalled();
  });

  it('reports a failed symbol, logs why, and keeps going with the rest', async () => {
    m.addHolding.mockResolvedValueOnce(holding({ symbol: 'TCS' })).mockRejectedValueOnce(new Error('db down'));
    const res = await post({ changes: [change('TCS'), change('INFY')] });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ succeeded: 1, failedSymbols: ['INFY'] });
    expect(m.logEvent).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', source: 'portfolio-import', meta: expect.objectContaining({ symbol: 'INFY' }) }));
  });

  it('answers success: false when nothing could be saved, so the screen does not say "Added"', async () => {
    m.addHolding.mockRejectedValue(new Error('db down'));
    const res = await post({ changes: [change('TCS')] });
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ success: false, data: { succeeded: 0, failedSymbols: ['TCS'] } });
    expect(m.resyncUserHoldings).not.toHaveBeenCalled();
  });
});
