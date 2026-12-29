import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  tasks: [] as Array<() => unknown>,
  calls: [] as string[],
  addHolding: vi.fn(),
  updateHolding: vi.fn(),
  deleteHolding: vi.fn(),
}));
vi.mock('next/server', () => ({ after: (task: () => unknown) => m.tasks.push(task) }));
vi.mock('@/lib/holdings', () => ({ addHolding: m.addHolding, updateHolding: m.updateHolding, deleteHolding: m.deleteHolding }));
const guardrails = vi.hoisted(() => vi.fn());
vi.mock('@/lib/alerts/guardrails', () => ({ createGuardrailAlertsForHolding: guardrails }));
const journal = vi.hoisted(() => vi.fn());
vi.mock('@/lib/tradeJournal/record', () => ({ recordHoldingEvent: journal }));
const resync = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/rag/userSync', () => ({ resyncUserHoldings: resync }));
const spawn = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/analysts/spawn', () => ({ autoSpawnForHolding: spawn }));

const listLots = vi.hoisted(() => vi.fn(async (): Promise<Record<string, unknown[]>> => ({})));
vi.mock('@/lib/tax/lotStore', () => ({ listLots }));

const { createHolding, changeHolding, removeHolding } = await import('./holdingCommands');

const holding = { id: 'h1', userId: 'u1', symbol: 'TCS', quantity: 10, avgPrice: 100 };
const runAfter = async () => {
  await Promise.all(m.tasks.splice(0).map((task) => task()));
};

beforeEach(() => {
  vi.clearAllMocks();
  m.tasks.length = 0;
  m.calls.length = 0;
  m.addHolding.mockResolvedValue(holding);
  m.updateHolding.mockResolvedValue({ holding: { ...holding, quantity: 12 }, previous: holding });
  m.deleteHolding.mockResolvedValue(holding);
  guardrails.mockImplementation(async () => {
    m.calls.push('guardrails');
  });
  journal.mockImplementation(async () => {
    m.calls.push('journal');
  });
});

describe('holding commands', () => {
  it('runs nothing until after the response', async () => {
    await createHolding('u1', { symbol: 'TCS', quantity: 10, avgPrice: 100 });
    await changeHolding('u1', 'h1', { quantity: 12, avgPrice: 100 });
    await removeHolding('u1', 'h1');
    for (const effect of [guardrails, journal, resync, spawn]) expect(effect).not.toHaveBeenCalled();
    expect(m.tasks.length).toBeGreaterThan(0);
  });

  it('a new holding gets guardrails, then its journal entry, a resync and an analyst', async () => {
    await createHolding('u1', { symbol: 'TCS', quantity: 10, avgPrice: 100 }, { reason: 'why' });
    await runAfter();
    expect(m.calls).toEqual(['guardrails', 'journal']);
    expect(journal).toHaveBeenCalledWith('u1', 'TCS', null, { quantity: 10, avgPrice: 100 }, 'why');
    expect(resync).toHaveBeenCalledWith('u1');
    expect(spawn).toHaveBeenCalledWith('u1', 'TCS');
  });

  it('a change journals before and after and resyncs', async () => {
    await changeHolding('u1', 'h1', { quantity: 12, avgPrice: 100 }, { salePrice: 120 });
    await runAfter();
    expect(journal).toHaveBeenCalledWith('u1', 'TCS', { quantity: 10, avgPrice: 100 }, { quantity: 12, avgPrice: 100 }, undefined, 120);
    expect(resync).toHaveBeenCalledTimes(1);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('says when a change leaves the saved lots not adding up, and keeps them', async () => {
    const lot = { quantity: 10, price: 100, purchaseDate: '2024-01-10' };
    listLots.mockResolvedValue({ h1: [lot] });
    expect(await changeHolding('u1', 'h1', { quantity: 12, avgPrice: 100 })).toMatchObject({ quantity: 12, lotsStale: true });
  });

  it('is not stale when the lots still add up, when there are none, or for another holding’s lots', async () => {
    listLots.mockResolvedValue({ h1: [{ quantity: 12, price: 100, purchaseDate: '2024-01-10' }] });
    expect(await changeHolding('u1', 'h1', { quantity: 12, avgPrice: 100 })).toMatchObject({ lotsStale: false });
    listLots.mockResolvedValue({ other: [{ quantity: 1, price: 1, purchaseDate: '2024-01-10' }] });
    expect(await changeHolding('u1', 'h1', { quantity: 12, avgPrice: 100 })).toMatchObject({ lotsStale: false });
  });

  it('does not fail a saved change when the lots cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    listLots.mockRejectedValue(new Error('down'));
    expect(await changeHolding('u1', 'h1', { quantity: 12, avgPrice: 100 })).toMatchObject({ lotsStale: false });
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('a removal journals the exit and resyncs', async () => {
    expect(await removeHolding('u1', 'h1', { reason: 'done' })).toBe(true);
    await runAfter();
    expect(journal).toHaveBeenCalledWith('u1', 'TCS', { quantity: 10, avgPrice: 100 }, null, 'done', undefined);
    expect(resync).toHaveBeenCalledTimes(1);
  });

  it('can leave the resync to a batch', async () => {
    await createHolding('u1', { symbol: 'TCS', quantity: 10, avgPrice: 100 }, { resync: false });
    await runAfter();
    expect(resync).not.toHaveBeenCalled();
  });

  it('schedules nothing for a holding that is not there', async () => {
    m.updateHolding.mockResolvedValue(null);
    m.deleteHolding.mockResolvedValue(null);
    expect(await changeHolding('u1', 'x', { quantity: 1, avgPrice: 1 })).toBeNull();
    expect(await removeHolding('u1', 'x')).toBe(false);
    expect(m.tasks).toHaveLength(0);
  });
});
