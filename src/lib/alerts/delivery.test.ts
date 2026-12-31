// At-least-once delivery with a claim (#657): the real store.ts and evaluate.ts run against a small in-memory collection, so the
// compare-and-set claim and the pending-delivery retry are exercised, not mocked.
import { ObjectId } from 'mongodb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Doc = Record<string, unknown> & { _id: ObjectId };

const m = vi.hoisted(() => ({
  docs: [] as Record<string, unknown>[],
  deliverNotification: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
  getQuotes: vi.fn<() => Promise<unknown[]>>(),
  logEvent: vi.fn(async () => {}),
}));

const same = (a: unknown, b: unknown): boolean => {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof ObjectId && b instanceof ObjectId) return a.equals(b);
  return a === b;
};

function matches(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, want]) => {
    if (key === 'pendingDelivery.claimedAt') {
      const until = (want as { $lte: Date }).$lte;
      return ((doc.pendingDelivery as Doc[] | undefined) ?? []).some((e) => (e.claimedAt as unknown as Date) <= until);
    }
    if (key === 'pendingDelivery') {
      const match = (want as { $elemMatch: Record<string, unknown> }).$elemMatch;
      return ((doc.pendingDelivery as Doc[] | undefined) ?? []).some((e) => matches(e, match));
    }
    return same(doc[key], want);
  });
}

interface Update {
  $set?: Record<string, unknown>;
  $inc?: Record<string, number>;
  $push?: { pendingDelivery: { $each: unknown[] } };
  $pull?: { pendingDelivery: { id: string } };
}

vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({
    collection: () => ({
      createIndexes: async () => [],
      find: (filter: Record<string, unknown>) => ({
        toArray: async () => structuredCloneDocs(m.docs.filter((d) => matches(d, filter))),
      }),
      updateOne: async (filter: Record<string, unknown>, update: Update) => {
        const doc = m.docs.find((d) => matches(d, filter));
        if (!doc) return { modifiedCount: 0 };
        const entries = (doc.pendingDelivery as Record<string, unknown>[] | undefined) ?? [];
        const claimedId = (filter.pendingDelivery as { $elemMatch: { id: string } } | undefined)?.$elemMatch.id;
        const target = entries.find((e) => e.id === claimedId);
        for (const [key, value] of Object.entries(update.$set ?? {})) {
          if (key === 'pendingDelivery.$.claimedAt') target!.claimedAt = value;
          else doc[key] = value;
        }
        if (update.$inc) target!.attempts = (target!.attempts as number) + update.$inc['pendingDelivery.$.attempts'];
        if (update.$push) doc.pendingDelivery = [...entries, ...update.$push.pendingDelivery.$each];
        if (update.$pull) doc.pendingDelivery = entries.filter((e) => e.id !== update.$pull!.pendingDelivery.id);
        return { modifiedCount: 1 };
      },
    }),
  }),
}));

function structuredCloneDocs(docs: Record<string, unknown>[]) {
  return docs.map((d) => ({
    ...d,
    pendingDelivery: (d.pendingDelivery as object[] | undefined)?.map((e) => ({ ...e })),
  }));
}

vi.mock('@/lib/account/lifecycleStore', () => ({ pausedUsersExcluded: async () => ({}) }));
vi.mock('@/lib/deployment-mode', () => ({ isHosted: () => false }));
vi.mock('@/lib/system/sharedData', () => ({ servesUser: () => true }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: m.logEvent }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ getQuotes: m.getQuotes, getPrices: vi.fn(), getRatios: vi.fn(), getCompany: vi.fn(async () => null) }));
vi.mock('@/lib/funds/api', () => ({ getFund: vi.fn() }));
vi.mock('@/lib/dashboard/iposApi', () => ({ getIposOrNull: vi.fn(async () => []) }));
vi.mock('@/lib/holdings', () => ({ listHoldings: vi.fn(async () => []) }));
vi.mock('@/lib/notifications/deliver', () => ({ deliverNotification: m.deliverNotification, resolveChannels: vi.fn(async () => ({})) }));

import { evaluateAlerts } from './evaluate';

const NOW = new Date('2026-09-07T06:00:00.000Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

const oneShot = () => ({
  _id: new ObjectId(),
  userId: 'local',
  type: 'price_threshold',
  symbol: 'RELIANCE',
  params: { direction: 'above', threshold: 1000 },
  note: null,
  status: 'active',
  rearm: false,
  cooldownMinutes: 60,
  armed: true,
  cooldownUntil: null,
  lastEvaluatedAt: null,
  triggeredAt: null,
  lastObservedValue: null,
  sentKeys: null,
  peakPrice: null,
  source: 'user',
  createdAt: new Date('2026-09-01T00:00:00Z'),
  updatedAt: new Date('2026-09-01T00:00:00Z'),
});

beforeEach(() => {
  vi.clearAllMocks();
  m.docs.length = 0;
  m.docs.push(oneShot());
  m.getQuotes.mockResolvedValue([{ symbol: 'RELIANCE', price: '1200', prev_close: '1200', change_pct: '0', week52_high: null, week52_low: null, as_of: NOW.toISOString() }]);
  m.deliverNotification.mockResolvedValue({});
});

const pending = () => (m.docs[0].pendingDelivery as { attempts: number }[] | undefined) ?? [];

describe('alert delivery', () => {
  it('delivers once when two cycles run over the same alert at the same time', async () => {
    const [a, b] = await Promise.all([evaluateAlerts(NOW), evaluateAlerts(later(0.01))]);
    expect(m.deliverNotification).toHaveBeenCalledTimes(1);
    expect(a.notified + b.notified).toBe(1);
    expect(pending()).toEqual([]);
  });

  it('claims the alert before delivering, with the message stored until it has gone out', async () => {
    m.deliverNotification.mockImplementationOnce(async () => {
      expect(m.docs[0].status).toBe('triggered');
      expect(pending()).toHaveLength(1);
      return {};
    });
    expect(await evaluateAlerts(NOW)).toMatchObject({ notified: 1, errors: 0 });
  });

  it('keeps a one-shot alert whose delivery failed and sends it on a later cycle, once', async () => {
    m.deliverNotification.mockRejectedValueOnce(new Error('database blip'));
    expect(await evaluateAlerts(NOW)).toMatchObject({ notified: 0, errors: 1 });
    expect(pending()).toHaveLength(1);

    expect(await evaluateAlerts(later(10))).toMatchObject({ notified: 1, errors: 0 });
    await evaluateAlerts(later(20));
    expect(m.deliverNotification).toHaveBeenCalledTimes(2);
    expect(pending()).toEqual([]);
  });

  it('leaves a delivery alone while the cycle that claimed it may still be sending it', async () => {
    m.deliverNotification.mockRejectedValueOnce(new Error('database blip'));
    await evaluateAlerts(NOW);
    await evaluateAlerts(later(1));
    expect(m.deliverNotification).toHaveBeenCalledTimes(1);
  });

  it('retries a pending delivery once when two later cycles overlap', async () => {
    m.deliverNotification.mockRejectedValueOnce(new Error('database blip'));
    await evaluateAlerts(NOW);
    await Promise.all([evaluateAlerts(later(10)), evaluateAlerts(later(10.01))]);
    expect(m.deliverNotification).toHaveBeenCalledTimes(2);
  });

  it('gives up after five attempts and says so in the event log', async () => {
    m.deliverNotification.mockRejectedValue(new Error('still down'));
    for (let i = 0; i < 8; i += 1) await evaluateAlerts(later(i * 10));
    expect(m.deliverNotification).toHaveBeenCalledTimes(5);
    expect(pending()).toEqual([]);
    expect(m.logEvent).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('gave up') }));
  });

  it('stops after five attempts when every run dies while sending', async () => {
    m.deliverNotification.mockImplementation(() => new Promise(() => {}));
    for (let i = 0; i < 8; i += 1) {
      void evaluateAlerts(later(i * 10)); // never settles, like a run the platform kills
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(m.deliverNotification).toHaveBeenCalledTimes(5);
    expect(pending()).toEqual([]);
    expect(m.logEvent).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('gave up') }));
  });

  it('does not send when the user changed the alert during the cycle', async () => {
    m.getQuotes.mockImplementationOnce(async () => {
      m.docs[0].status = 'paused';
      m.docs[0].updatedAt = later(0);
      return [{ symbol: 'RELIANCE', price: '1200', prev_close: '1200', change_pct: '0', week52_high: null, week52_low: null }];
    });
    await evaluateAlerts(NOW);
    expect(m.deliverNotification).not.toHaveBeenCalled();
    expect(m.docs[0].status).toBe('paused');
  });
});
