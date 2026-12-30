import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Holding } from '@/lib/holdings';
import type { MatchResult } from './match';
import type { ExtractedHolding } from './types';

const listHoldings = vi.fn<(userId: string) => Promise<Holding[]>>();
vi.mock('@/lib/holdings', () => ({ listHoldings: (userId: string) => listHoldings(userId) }));

const matchHolding = vi.fn<(extracted: ExtractedHolding) => Promise<MatchResult>>();
vi.mock('./match', () => ({ matchHolding: (e: ExtractedHolding) => matchHolding(e) }));

const { buildProposedChanges } = await import('./diff');

const holding = (over: Partial<Holding> = {}): Holding => ({
  id: 'h1',
  userId: 'u1',
  symbol: 'TCS',
  quantity: 5,
  avgPrice: 3000,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...over,
});

const extracted = (over: Partial<ExtractedHolding> = {}): ExtractedHolding => ({
  rawSymbol: 'TCS',
  rawName: null,
  quantity: 10,
  avgPrice: 3200,
  ...over,
});

beforeEach(() => {
  listHoldings.mockReset();
  matchHolding.mockReset();
});

describe('buildProposedChanges', () => {
  it('proposes a create when the matched symbol is not already held', async () => {
    listHoldings.mockResolvedValue([]);
    matchHolding.mockResolvedValue({
      matchStatus: 'matched',
      matchedSymbol: 'TCS',
      matchedName: 'Tata Consultancy Services',
      candidates: [],
    });

    const [change] = await buildProposedChanges('u1', [extracted()]);
    expect(change.action).toBe('create');
    expect(change.existingHoldingId).toBeNull();
    expect(change.before).toBeNull();
    expect(change.after).toEqual({ quantity: 10, avgPrice: 3200 });
  });

  it('proposes an update with a before/after when the symbol is already held', async () => {
    listHoldings.mockResolvedValue([holding({ id: 'existing-1', symbol: 'TCS', quantity: 5, avgPrice: 3000 })]);
    matchHolding.mockResolvedValue({
      matchStatus: 'matched',
      matchedSymbol: 'TCS',
      matchedName: 'Tata Consultancy Services',
      candidates: [],
    });

    const [change] = await buildProposedChanges('u1', [extracted()]);
    expect(change.action).toBe('update');
    expect(change.existingHoldingId).toBe('existing-1');
    expect(change.before).toEqual({ quantity: 5, avgPrice: 3000 });
    expect(change.after).toEqual({ quantity: 10, avgPrice: 3200 });
  });

  it('carries an ambiguous match through with its candidates, defaulting to create', async () => {
    listHoldings.mockResolvedValue([]);
    matchHolding.mockResolvedValue({
      matchStatus: 'ambiguous',
      matchedSymbol: null,
      matchedName: null,
      candidates: [{ type: 'company', symbol: 'TATAMOTORS', name: 'Tata Motors' }],
    });

    const [change] = await buildProposedChanges('u1', [extracted({ rawSymbol: null, rawName: 'Tata' })]);
    expect(change.matchStatus).toBe('ambiguous');
    expect(change.candidates).toHaveLength(1);
    expect(change.action).toBe('create');
    expect(change.existingHoldingId).toBeNull();
  });

  it('only matches an existing holding scoped to the current user\'s list', async () => {
    listHoldings.mockResolvedValue([holding({ id: 'other-user-holding', symbol: 'INFY' })]);
    matchHolding.mockResolvedValue({
      matchStatus: 'matched',
      matchedSymbol: 'TCS',
      matchedName: 'Tata Consultancy Services',
      candidates: [],
    });

    const [change] = await buildProposedChanges('u1', [extracted()]);
    expect(change.action).toBe('create');
  });

  it('merges two rows that match the same symbol before previewing them', async () => {
    listHoldings.mockResolvedValue([holding()]);
    matchHolding.mockResolvedValue({ matchStatus: 'matched', matchedSymbol: 'TCS', matchedName: 'Tata Consultancy Services', candidates: [] });

    const changes = await buildProposedChanges('u1', [extracted({ quantity: 1, avgPrice: 100 }), extracted({ quantity: 3, avgPrice: 200 })]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ action: 'update', after: { quantity: 4, avgPrice: 175 } });
  });

  it('looks up only a few rows at a time, keeping their order (#916)', async () => {
    listHoldings.mockResolvedValue([]);
    let running = 0;
    let peak = 0;
    matchHolding.mockImplementation(async (e) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
      return { matchStatus: 'matched', matchedSymbol: e.rawSymbol, matchedName: e.rawSymbol, candidates: [] };
    });
    const rows = Array.from({ length: 23 }, (_, i) => extracted({ rawSymbol: `S${i}` }));

    const changes = await buildProposedChanges('u1', rows);

    expect(peak).toBe(3);
    expect(changes.map((c) => c.matchedSymbol)).toEqual(rows.map((r) => r.rawSymbol));
  });

  it('stops looking up once the time budget is spent, so an outage cannot outlast the request', async () => {
    listHoldings.mockResolvedValue([]);
    let now = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    matchHolding.mockImplementation(async () => {
      now += 15_000;
      return { matchStatus: 'unavailable', matchedSymbol: null, matchedName: null, candidates: [] };
    });
    const rows = Array.from({ length: 50 }, (_, i) => extracted({ rawSymbol: `S${i}` }));

    const changes = await buildProposedChanges('u1', rows);
    clock.mockRestore();

    expect(matchHolding.mock.calls.length).toBeLessThan(6);
    expect(changes).toHaveLength(50);
    expect(changes.every((c) => c.matchStatus === 'unavailable')).toBe(true);
  });

  it('counts time already spent reading the file against the lookup budget (#916)', async () => {
    listHoldings.mockResolvedValue([]);

    const changes = await buildProposedChanges('u1', [extracted({ rawSymbol: 'S1' })], Date.now() - 36_000);

    expect(matchHolding).not.toHaveBeenCalled();
    expect(changes[0].matchStatus).toBe('unavailable');
  });
});
