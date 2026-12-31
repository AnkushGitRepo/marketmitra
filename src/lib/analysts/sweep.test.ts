import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalystRecord } from './engine';

const h = vi.hoisted(() => ({
  initiate: vi.fn(),
  heartbeat: vi.fn(),
  findPrefs: vi.fn(),
  listInitializing: vi.fn(),
  listDueForHeartbeat: vi.fn(),
  deferAnalyst: vi.fn(async () => undefined),
  markAttempt: vi.fn(async () => undefined),
  markFailure: vi.fn(async () => null),
  spawnAnalyst: vi.fn(async () => null),
  getAnalyst: vi.fn(),
  claim: vi.fn(),
}));

vi.mock('@/lib/analysts/inFlight', () => ({ tryClaimAnalyst: h.claim }));
vi.mock('@/lib/analysts/deps', () => ({ realDeps: () => ({ now: () => new Date('2026-11-11T11:00:00Z') }) }));
vi.mock('@/lib/analysts/engine', () => ({ initiate: h.initiate, heartbeat: h.heartbeat }));
// The real preferences store over a fake collection, so a failed read behaves as it does in production.
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => ({ findOne: h.findPrefs }) }) }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: vi.fn() }));
vi.mock('@/lib/analysts/store', () => ({
  ensureAnalystIndexes: vi.fn(async () => undefined),
  listMissingHoldingAnalysts: vi.fn(async () => []),
  countDueForHeartbeat: vi.fn(async () => 3),
  requeueRetryable: vi.fn(async () => 0),
  listInitializing: h.listInitializing,
  listDueForHeartbeat: h.listDueForHeartbeat,
  deferAnalyst: h.deferAnalyst,
  markAttempt: h.markAttempt,
  markFailure: h.markFailure,
  spawnAnalyst: h.spawnAnalyst,
  getAnalyst: h.getAnalyst,
}));

import { runStockAnalystSweep } from './sweep';

const rec = (userId: string, symbol: string): AnalystRecord => ({ userId, symbol }) as AnalystRecord;
const stored = (over: Partial<AnalystRecord> = {}) => ({ dossier: null, lastCheckedAt: null, ...over }) as AnalystRecord;
/** The record read under the claim: waiting for a dossier in the first loop, due for a check in the second. */
const fresh = (status: AnalystRecord['status']) => h.getAnalyst.mockImplementation(async (userId: string, symbol: string) => ({ ...stored({ status }), userId, symbol }));

beforeEach(() => {
  vi.clearAllMocks();
  h.listInitializing.mockResolvedValue([]);
  h.listDueForHeartbeat.mockResolvedValue([]);
  h.findPrefs.mockResolvedValue(null);
  h.claim.mockResolvedValue(async () => undefined);
  fresh('initializing');
});

describe('runStockAnalystSweep', () => {
  it('reports how many checks it left due (#750)', async () => {
    expect((await runStockAnalystSweep()).counts.stillDue).toBe(3);
  });

  it('sends a deferred analyst to the back of the queue', async () => {
    h.listInitializing.mockResolvedValue([rec('u1', 'ACC')]);
    h.initiate.mockResolvedValue('deferred');
    const out = await runStockAnalystSweep();
    expect(out.counts.deferred).toBe(1);
    expect(h.deferAnalyst).toHaveBeenCalledWith('u1', 'ACC', expect.any(Date));
  });

  it('skips a user who switched automatic analysts off, and passes the analyst over', async () => {
    h.findPrefs.mockResolvedValue({ prefs: { agents: { auto: false } } });
    h.listInitializing.mockResolvedValue([rec('u1', 'ACC')]);
    const out = await runStockAnalystSweep();
    expect(out.counts.skippedOff).toBe(1);
    expect(h.initiate).not.toHaveBeenCalled();
    expect(h.deferAnalyst).toHaveBeenCalled();
  });

  it('treats an unreadable preference as off, so a database error never spends the key', async () => {
    h.findPrefs.mockRejectedValue(new Error('db down'));
    h.listInitializing.mockResolvedValue([rec('u1', 'ACC')]);
    await runStockAnalystSweep();
    expect(h.initiate).not.toHaveBeenCalled();
  });

  it('stamps every attempted check, even one that returns no data', async () => {
    h.listDueForHeartbeat.mockResolvedValue([rec('u1', 'GONE')]);
    h.heartbeat.mockResolvedValue('no_data');
    fresh('active');
    await runStockAnalystSweep();
    expect(h.markAttempt).toHaveBeenCalledWith('u1', 'GONE', expect.any(Date));
  });

  it('starts no further dossier build once the time budget is spent', async () => {
    const real = Date.now;
    let t = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => t);
    h.listInitializing.mockResolvedValue([rec('u1', 'A'), rec('u1', 'B')]);
    h.initiate.mockImplementation(async () => {
      t += 250_000;
      return 'initiated';
    });
    const out = await runStockAnalystSweep();
    expect(h.initiate).toHaveBeenCalledTimes(1);
    expect(out.counts.initiated).toBe(1);
    Date.now = real;
    vi.restoreAllMocks();
  });

  it('spends nothing on an analyst another run holds', async () => {
    h.claim.mockResolvedValue(null);
    h.listInitializing.mockResolvedValue([rec('u1', 'A')]);
    h.listDueForHeartbeat.mockResolvedValue([rec('u1', 'B')]);
    await runStockAnalystSweep();
    expect(h.initiate).not.toHaveBeenCalled();
    expect(h.heartbeat).not.toHaveBeenCalled();
  });

  it('skips work another run finished since the list was read', async () => {
    h.listInitializing.mockResolvedValue([rec('u1', 'A')]);
    h.listDueForHeartbeat.mockResolvedValue([rec('u1', 'B')]);
    h.getAnalyst.mockImplementation(async (_u: string, symbol: string) =>
      symbol === 'A' ? stored({ status: 'active', dossier: {} as never }) : stored({ status: 'active', lastCheckedAt: new Date('2026-11-11T10:59:00Z') })
    );
    await runStockAnalystSweep();
    expect(h.initiate).not.toHaveBeenCalled();
    expect(h.heartbeat).not.toHaveBeenCalled();
  });
});
