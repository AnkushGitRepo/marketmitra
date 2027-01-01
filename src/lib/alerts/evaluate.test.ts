import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Alert } from './types';

// --- mocks: everything that touches the network or the database ---------

const {
  listActiveAlerts,
  claimAlertTransition,
  getQuotes,
  getCompany,
  getPrices,
  getRatios,
  getFund,
  getIpos,
  listHoldings,
  deliverNotification,
  resolveChannels,
  fetchIndexHistory,
  logEvent,
  completeDelivery,
} = vi.hoisted(() => ({
  fetchIndexHistory: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []),
  completeDelivery: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  logEvent: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  listActiveAlerts: vi.fn<() => Promise<Alert[]>>(),
  claimAlertTransition: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
  getQuotes: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(),
  getCompany: vi.fn<(symbol: string) => Promise<{ name: string } | null>>(async () => null),
  getPrices: vi.fn<(...args: unknown[]) => Promise<unknown[] | null>>(async () => null),
  getRatios: vi.fn<(symbol: string) => Promise<unknown[] | null>>(async () => null),
  getFund: vi.fn<(code: number) => Promise<unknown>>(async () => null),
  getIpos: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []),
  listHoldings: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(),
  deliverNotification: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
  resolveChannels: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ email: false, webhook: false })),
}));

vi.mock('@/lib/system/eventLog', () => ({ logEvent }));
vi.mock('./store', () => ({
  listActiveAlerts,
  claimAlertTransition,
  listPendingDeliveries: async () => [],
  reclaimDelivery: async () => true,
  completeDelivery,
}));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ getQuotes, getCompany, getPrices, getRatios }));
vi.mock('@/lib/dashboard/yahooQuote', () => ({ fetchIndexHistory, isTrackedIndexName: (s: string) => s === 'NIFTY 50' }));
vi.mock('@/lib/funds/api', () => ({ getFund }));
vi.mock('@/lib/dashboard/iposApi', () => ({
  getIpos,
  getIposOrNull: (...args: unknown[]) => getIpos(...args),
}));
vi.mock('@/lib/holdings', () => ({ listHoldings }));
vi.mock('@/lib/notifications/deliver', () => ({ deliverNotification, resolveChannels }));

// import under test AFTER the mocks are registered
import { evaluateAlerts } from './evaluate';

const NOW = new Date('2026-09-07T06:00:00.000Z');

const alert = (over: Partial<Alert>): Alert => ({
  id: 'a1',
  userId: 'u1',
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
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

const quote = (symbol: string, price: number) => ({
  symbol,
  price: String(price),
  prev_close: String(price),
  change_pct: '0',
  week52_high: String(price * 1.5),
  week52_low: String(price * 0.5),
  as_of: NOW.toISOString(),
  source_tier: 'tier2_yfinance',
});

beforeEach(() => {
  vi.clearAllMocks();
  listHoldings.mockResolvedValue([]);
  getPrices.mockResolvedValue(null);
});

describe('evaluateAlerts', () => {
  it('does nothing (no quote fetch) when there are no active alerts', async () => {
    listActiveAlerts.mockResolvedValue([]);
    const summary = await evaluateAlerts(NOW);
    expect(summary).toEqual({
      activeAlerts: 0,
      symbolsQuoted: 0,
      iposFetched: 0,
      notified: 0,
      skippedNoData: 0,
      errors: 0,
    });
    expect(getQuotes).not.toHaveBeenCalled();
  });

  it('fires a price alert that crosses its threshold and delivers once', async () => {
    listActiveAlerts.mockResolvedValue([alert({ params: { direction: 'above', threshold: 1000 } })]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 1200)]);

    const summary = await evaluateAlerts(NOW);

    expect(summary.notified).toBe(1);
    expect(deliverNotification).toHaveBeenCalledOnce();
    const [userId, payload] = deliverNotification.mock.calls[0];
    expect(userId).toBe('u1');
    expect(payload).toMatchObject({ kind: 'alert' });
    const [claimed, patch] = claimAlertTransition.mock.calls[0] as [Alert, Record<string, unknown>];
    expect(claimed.id).toBe('a1');
    expect(patch.status).toBe('triggered');
  });

  it('does not fire when the condition is not met, but still records the observation', async () => {
    listActiveAlerts.mockResolvedValue([alert({ params: { direction: 'above', threshold: 5000 } })]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 1200)]);

    const summary = await evaluateAlerts(NOW);

    expect(summary.notified).toBe(0);
    expect(deliverNotification).not.toHaveBeenCalled();
    const [, patch] = claimAlertTransition.mock.calls[0] as [Alert, Record<string, unknown>];
    expect(patch.lastObservedValue).toBe(1200);
    expect(patch.status).toBeUndefined();
  });

  it('skips (skippedNoData) an alert whose symbol has no quote — never fires on missing data', async () => {
    listActiveAlerts.mockResolvedValue([alert({})]);
    getQuotes.mockResolvedValue([]); // upstream returned nothing

    const summary = await evaluateAlerts(NOW);

    expect(summary).toMatchObject({ activeAlerts: 1, skippedNoData: 1, notified: 0 });
    expect(deliverNotification).not.toHaveBeenCalled();
    const [, patch] = claimAlertTransition.mock.calls[0] as [Alert, Record<string, unknown>];
    expect(patch.status).toBeUndefined();
  });

  it("fires a trailing_stop alert once price falls trailPct% below its ratcheted peak, and persists the peak every cycle", async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ type: 'trailing_stop', params: { trailPct: 10 }, peakPrice: 200 }),
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 175)]); // 175 <= 200 * 0.9 = 180 -> triggers

    const summary = await evaluateAlerts(NOW);

    expect(summary.notified).toBe(1);
    const [, patch] = claimAlertTransition.mock.calls[0] as [Alert, Record<string, unknown>];
    expect(patch.peakPrice).toBe(200); // unchanged — price fell, didn't make a new high
  });

  it("does not fire a trailing_stop alert above its floor, but still ratchets the peak up", async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ type: 'trailing_stop', params: { trailPct: 10 }, peakPrice: 200 }),
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 250)]); // new high, floor becomes 225

    const summary = await evaluateAlerts(NOW);

    expect(summary.notified).toBe(0);
    const [, patch] = claimAlertTransition.mock.calls[0] as [Alert, Record<string, unknown>];
    expect(patch.peakPrice).toBe(250);
  });

  it("fires a cumulative_drawdown alert on a multi-session slide even with a flat day today", async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ type: 'cumulative_drawdown', params: { windowSessions: 4, pct: 15 } }),
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 60)]); // today's live price
    getPrices.mockResolvedValue([
      { trade_date: '2026-09-01', close: '100' },
      { trade_date: '2026-09-02', close: '90' },
      { trade_date: '2026-09-03', close: '80' },
      { trade_date: '2026-09-04', close: '70' },
      { trade_date: '2026-09-05', close: '65' },
    ]); // 4 sessions before the most recent bar (idx 0) -> 100; (60-100)/100 = -40%

    const summary = await evaluateAlerts(NOW);

    expect(summary.notified).toBe(1);
    expect(getPrices).toHaveBeenCalledWith('RELIANCE', '1mo');
  });

  it('reads an index\'s history from the index source for a drawdown alert (#1016)', async () => {
    listActiveAlerts.mockResolvedValue([alert({ type: 'cumulative_drawdown', symbol: 'NIFTY 50', params: { windowSessions: 2, pct: 15 } })]);
    getQuotes.mockResolvedValue([quote('NIFTY 50', 60)]);
    fetchIndexHistory.mockResolvedValue([
      { trade_date: '2026-09-05', close: '65' },
      { trade_date: '2026-09-04', close: '80' },
      { trade_date: '2026-09-03', close: '100' },
    ]);

    const summary = await evaluateAlerts(NOW);

    expect(summary.notified).toBe(1);
    expect(fetchIndexHistory).toHaveBeenCalledWith('NIFTY 50', '1mo');
    expect(getPrices).not.toHaveBeenCalled();
  });

  it('does not request price history for a symbol that has no quote (#996)', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ type: 'cumulative_drawdown', symbol: 'NOSUCH', params: { windowSessions: 4, pct: 15 } }),
    ]);
    getQuotes.mockResolvedValue([]);

    const summary = await evaluateAlerts(NOW);

    expect(getPrices).not.toHaveBeenCalled();
    expect(summary.skippedNoData).toBe(1);
  });

  it("skips (skippedNoData) a cumulative_drawdown alert when there isn't enough price history yet", async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ type: 'cumulative_drawdown', params: { windowSessions: 4, pct: 15 } }),
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 60)]);
    getPrices.mockResolvedValue([{ trade_date: '2026-09-05', close: '65' }]); // too few bars

    const summary = await evaluateAlerts(NOW);

    expect(summary).toMatchObject({ skippedNoData: 1, notified: 0 });
  });

    it('evaluates a whole-portfolio P&L alert against the user\'s holdings + quotes', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({
        id: 'p1',
        type: 'portfolio_pnl',
        symbol: null,
        params: { metric: 'unrealized_pnl', direction: 'above', threshold: 1000 },
      }),
    ]);
    listHoldings.mockResolvedValue([
      { id: 'h1', userId: 'u1', symbol: 'RELIANCE', quantity: 10, avgPrice: 100, createdAt: NOW, updatedAt: NOW },
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 300)]); // value 3000, cost 1000, pnl +2000

    const summary = await evaluateAlerts(NOW);

    expect(listHoldings).toHaveBeenCalledWith('u1');
    expect(summary.notified).toBe(1);
    expect(getQuotes.mock.calls[0][0]).toContain('RELIANCE');
  });

  it('skips a total_value alert while any holding has no price (#658)', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ type: 'portfolio_pnl', symbol: null, params: { metric: 'total_value', direction: 'below', threshold: 5000 } }),
    ]);
    listHoldings.mockResolvedValue([
      { id: 'h1', userId: 'u1', symbol: 'RELIANCE', quantity: 10, avgPrice: 100, createdAt: NOW, updatedAt: NOW },
      { id: 'h2', userId: 'u1', symbol: 'TCS', quantity: 10, avgPrice: 100, createdAt: NOW, updatedAt: NOW },
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 300)]);

    expect(await evaluateAlerts(NOW)).toMatchObject({ notified: 0, skippedNoData: 1 });
    expect(deliverNotification).not.toHaveBeenCalled();
  });

  it('ipo_watch: notifies once per (IPO, trigger) and stores sentKeys', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({
        id: 'w1',
        type: 'ipo_watch',
        symbol: null,
        params: { triggers: { opens: true, lastDay: true, allotmentListing: true }, ipoType: 'all' },
        sentKeys: [],
      }),
    ]);
    getIpos.mockResolvedValue([
      { slug: 'a-ipo', name: 'A', category: 'mainboard', status: 'open', gmp: null, gmp_pct: null,
        open_date: '2026-09-07', close_date: null, allotment_date: null, listing_date: null },
    ]);

    const summary = await evaluateAlerts(new Date('2026-09-07T06:00:00Z')); // 2026-09-07 IST

    expect(summary.iposFetched).toBe(1);
    expect(summary.notified).toBe(1);
    const [, patch] = claimAlertTransition.mock.calls[0] as [Alert, Record<string, unknown>];
    expect(patch.sentKeys).toEqual(['a-ipo:opens']);
  });

  it('ipo: a late allotment notice needs the params to be older than the day (#696)', async () => {
    const edited = (paramsChangedAt?: Date) =>
      alert({
        type: 'ipo',
        symbol: null,
        params: { ipoSlug: 'a-ipo', trigger: 'allotment_listing' },
        createdAt: new Date('2026-09-01T06:00:00Z'),
        paramsChangedAt,
      });
    getIpos.mockResolvedValue([
      { slug: 'a-ipo', name: 'A', category: 'mainboard', status: 'closed', gmp: null, gmp_pct: null,
        open_date: '2026-09-02', close_date: '2026-09-04', allotment_date: '2026-09-06', listing_date: null },
    ]);
    const today = new Date('2026-09-07T06:00:00Z');

    listActiveAlerts.mockResolvedValue([edited(today)]);
    expect((await evaluateAlerts(today)).notified).toBe(0);

    listActiveAlerts.mockResolvedValue([edited()]);
    expect((await evaluateAlerts(today)).notified).toBe(1);
  });

  it('ipo_watch: an unreachable IPO service leaves the sent keys alone, so nothing is sent twice after it recovers', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({
        id: 'w1', type: 'ipo_watch', symbol: null,
        params: { triggers: { opens: true, lastDay: true, allotmentListing: true }, ipoType: 'all' },
        sentKeys: ['a-ipo:opens'],
      }),
    ]);
    getIpos.mockResolvedValue(null as unknown as unknown[]);

    const summary = await evaluateAlerts(new Date('2026-09-07T06:00:00Z'));

    expect(summary.notified).toBe(0);
    expect(claimAlertTransition).not.toHaveBeenCalled();
  });

  it('ipo_watch: a failed delivery is retried next cycle while the ones that went out are not repeated', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({
        id: 'w1', type: 'ipo_watch', symbol: null,
        params: { triggers: { opens: true, lastDay: true, allotmentListing: true }, ipoType: 'all' },
        sentKeys: [],
      }),
    ]);
    getIpos.mockResolvedValue([
      { slug: 'a-ipo', name: 'A', category: 'mainboard', status: 'open', gmp: null, gmp_pct: null,
        open_date: '2026-09-07', close_date: null, allotment_date: null, listing_date: null },
      { slug: 'b-ipo', name: 'B', category: 'mainboard', status: 'open', gmp: null, gmp_pct: null,
        open_date: '2026-09-07', close_date: null, allotment_date: null, listing_date: null },
    ]);
    deliverNotification.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('channel down'));

    const summary = await evaluateAlerts(new Date('2026-09-07T06:00:00Z'));

    expect(summary.notified).toBe(1);
    const [, patch] = claimAlertTransition.mock.calls[0] as [Alert, Record<string, unknown>];
    // Both keys are claimed; only the message that went out is cleared, the other waits for a retry.
    expect(patch.sentKeys).toEqual(['a-ipo:opens', 'b-ipo:opens']);
    expect(completeDelivery).toHaveBeenCalledTimes(1);
  });

  it('ipo_watch: an empty IPO list leaves the sent keys alone', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({
        id: 'w1', type: 'ipo_watch', symbol: null,
        params: { triggers: { opens: true, lastDay: true, allotmentListing: true }, ipoType: 'all' },
        sentKeys: ['a-ipo:opens'],
      }),
    ]);
    getIpos.mockResolvedValue([]);
    await evaluateAlerts(NOW);
    expect(claimAlertTransition).not.toHaveBeenCalled();
  });

  it('portfolio_rules: a failed holdings lookup leaves the sent keys alone', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({
        id: 'r1', type: 'portfolio_rules', symbol: null,
        params: { profitMilestonesPct: [100], costDrawdownPct: [], maxPositionWeightPct: null, week52High: false },
        sentKeys: ['ms:TCS:100'],
      }),
    ]);
    listHoldings.mockRejectedValue(new Error('db down'));
    getQuotes.mockResolvedValue([]);

    expect(await evaluateAlerts(NOW)).toMatchObject({ notified: 0, skippedNoData: 1, errors: 1 });
    expect(claimAlertTransition).not.toHaveBeenCalled();
  });

  it('ipo_watch: does not re-notify keys already sent', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({
        id: 'w1', type: 'ipo_watch', symbol: null,
        params: { triggers: { opens: true, lastDay: false, allotmentListing: false }, ipoType: 'all' },
        sentKeys: ['a-ipo:opens'],
      }),
    ]);
    getIpos.mockResolvedValue([
      { slug: 'a-ipo', name: 'A', category: 'mainboard', status: 'open', gmp: null, gmp_pct: null,
        open_date: '2026-09-07', close_date: null, allotment_date: null, listing_date: null },
    ]);
    const summary = await evaluateAlerts(new Date('2026-09-07T06:00:00Z'));
    expect(summary.notified).toBe(0);
    expect(deliverNotification).not.toHaveBeenCalled();
  });

  it('per-IPO ipo alert: fires on its trigger day and goes triggered', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ id: 'i1', type: 'ipo', symbol: null, params: { ipoSlug: 'a-ipo', trigger: 'opens' } }),
    ]);
    getIpos.mockResolvedValue([
      { slug: 'a-ipo', name: 'A', category: 'mainboard', status: 'open', gmp: null, gmp_pct: null,
        open_date: '2026-09-07', close_date: null, allotment_date: null, listing_date: null },
    ]);
    const summary = await evaluateAlerts(new Date('2026-09-07T06:00:00Z'));
    expect(summary.notified).toBe(1);
    const [, patch] = claimAlertTransition.mock.calls[0] as [Alert, Record<string, unknown>];
    expect(patch.status).toBe('triggered');
  });

  it('does not fetch /ipos when there are no ipo alerts', async () => {
    listActiveAlerts.mockResolvedValue([alert({ params: { direction: 'above', threshold: 1000 } })]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 1200)]);
    await evaluateAlerts(NOW);
    expect(getIpos).not.toHaveBeenCalled();
  });

  it('counts a delivery failure as an error and keeps going', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ id: 'a1', symbol: 'RELIANCE', params: { direction: 'above', threshold: 100 } }),
      alert({ id: 'a2', symbol: 'TCS', params: { direction: 'above', threshold: 100 } }),
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 200), quote('TCS', 200)]);
    deliverNotification.mockRejectedValueOnce(new Error('smtp down'));

    const summary = await evaluateAlerts(NOW);

    expect(summary.errors).toBe(1);
    expect(summary.notified).toBe(1); // the second one still delivered
    expect(claimAlertTransition).toHaveBeenCalledTimes(2);
  });
});

describe('valuation_pe alerts', () => {
  const peAlert = alert({ type: 'valuation_pe', symbol: 'TCS', params: { maxPe: 20 } });
  const peRatios = (value: string) => [{ name: 'Stock P/E', value }];

  beforeEach(() => {
    listActiveAlerts.mockResolvedValue([peAlert]);
    getQuotes.mockResolvedValue([quote('TCS', 3000)]);
  });

  it('fires when the P/E is at the level, naming both numbers', async () => {
    getRatios.mockResolvedValue(peRatios('20'));
    const summary = await evaluateAlerts(NOW);
    expect(summary.notified).toBe(1);
    expect(deliverNotification).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ title: 'TCS P/E is 20.0', body: expect.stringContaining('at or below 20') }),
      expect.anything()
    );
  });

  it('does not fire above the level', async () => {
    getRatios.mockResolvedValue(peRatios('20.1'));
    expect((await evaluateAlerts(NOW)).notified).toBe(0);
  });

  it('skips a loss-making or unknown P/E instead of calling it cheap', async () => {
    for (const ratios of [peRatios('-5'), null]) {
      getRatios.mockResolvedValue(ratios);
      const summary = await evaluateAlerts(NOW);
      expect(summary).toMatchObject({ notified: 0, skippedNoData: 1, errors: 0 });
    }
  });

  it('reads each symbol once however many alerts watch it', async () => {
    listActiveAlerts.mockResolvedValue([peAlert, { ...peAlert, id: 'a2', userId: 'u2' }]);
    getRatios.mockResolvedValue(peRatios('30'));
    await evaluateAlerts(NOW);
    expect(getRatios).toHaveBeenCalledTimes(1);
  });
});

describe('nav_threshold alerts', () => {
  const navAlert = alert({ type: 'nav_threshold', symbol: null, params: { schemeCode: 120503, fundName: 'Axis ELSS', direction: 'below', threshold: 100 } });

  beforeEach(() => {
    listActiveAlerts.mockResolvedValue([navAlert]);
    getQuotes.mockResolvedValue([]);
  });

  it('fires on the stored NAV, naming the fund and the NAV date', async () => {
    getFund.mockResolvedValue({ nav: 99.5, nav_date: '2026-09-04' });
    expect((await evaluateAlerts(NOW)).notified).toBe(1);
    expect(deliverNotification).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ title: expect.stringContaining('Axis ELSS'), body: expect.stringContaining('2026-09-04'), href: '/funds/120503' }),
      expect.anything()
    );
  });

  it('does not fire on the other side, and skips an unknown NAV', async () => {
    getFund.mockResolvedValue({ nav: 101, nav_date: '2026-09-04' });
    expect((await evaluateAlerts(NOW)).notified).toBe(0);
    getFund.mockResolvedValue(null);
    expect(await evaluateAlerts(NOW)).toMatchObject({ notified: 0, skippedNoData: 1, errors: 0 });
  });

  it('reads each scheme once, and asks for no stock quote', async () => {
    listActiveAlerts.mockResolvedValue([navAlert, { ...navAlert, id: 'a2' }]);
    getFund.mockResolvedValue({ nav: 200, nav_date: null });
    await evaluateAlerts(NOW);
    expect(getFund).toHaveBeenCalledTimes(1);
    expect(getQuotes).toHaveBeenCalledWith([]);
  });

  it('skips an inactive scheme even when its last NAV crosses the threshold', async () => {
    getFund.mockResolvedValue({ nav: 95, nav_date: '2026-09-04', is_active: false });
    expect(await evaluateAlerts(NOW)).toMatchObject({ notified: 0, skippedNoData: 1, errors: 0 });
    expect(deliverNotification).not.toHaveBeenCalled();
  });

  it('skips a stale or undated NAV even when it crosses the threshold', async () => {
    getFund.mockResolvedValue({ nav: 95, nav_date: '2026-08-20', is_active: true });
    expect(await evaluateAlerts(NOW)).toMatchObject({ notified: 0, skippedNoData: 1, errors: 0 });
    getFund.mockResolvedValue({ nav: 95, nav_date: null, is_active: true });
    expect(await evaluateAlerts(NOW)).toMatchObject({ notified: 0, skippedNoData: 1, errors: 0 });
    expect(deliverNotification).not.toHaveBeenCalled();
  });
});

describe('cycle resilience and error reporting', () => {
  it('logs which alert failed and why, instead of dropping the error', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ id: 'a1', symbol: 'RELIANCE', params: { direction: 'above', threshold: 100 } }),
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 200)]);
    deliverNotification.mockRejectedValueOnce(new Error('smtp down'));

    await evaluateAlerts(NOW);

    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'error',
        source: 'alerts.evaluate',
        meta: expect.objectContaining({ alertId: 'a1', type: 'price_threshold' }),
      })
    );
  });

  it('does not abort the cycle when the quote lookup fails; the alert is skipped, nothing fires', async () => {
    listActiveAlerts.mockResolvedValue([alert({ params: { direction: 'above', threshold: 100 } })]);
    getQuotes.mockRejectedValue(new Error('quote service down'));

    const summary = await evaluateAlerts(NOW);

    expect(summary.errors).toBeGreaterThanOrEqual(1);
    expect(summary.notified).toBe(0);
    expect(deliverNotification).not.toHaveBeenCalled();
    expect(logEvent).toHaveBeenCalled();
  });

  it('does not abort the cycle when a drawdown history lookup fails', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ id: 'a1', symbol: 'RELIANCE', params: { direction: 'above', threshold: 100 } }),
      alert({
        id: 'a2',
        type: 'cumulative_drawdown',
        symbol: 'TCS',
        params: { sessions: 5, dropPct: 5 },
      }),
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 200), quote('TCS', 200)]);
    getPrices.mockRejectedValue(new Error('prices down'));

    const summary = await evaluateAlerts(NOW);

    expect(summary.notified).toBe(1); // the plain price alert still fires
  });
});

describe('cycle summary (#661)', () => {
  it('adds up every alert: sent, skipped for no data and failed to deliver', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ id: 'sent' }),
      alert({ id: 'no-data', symbol: 'UNKNOWN' }),
      alert({ id: 'fails' }),
      alert({ id: 'quiet', params: { direction: 'above', threshold: 9999 } }),
      alert({ id: 'trailing-no-data', type: 'trailing_stop', symbol: 'UNKNOWN', params: { trailPct: 10 } }),
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 1200)]);
    deliverNotification.mockRejectedValueOnce(new Error('down'));

    const summary = await evaluateAlerts(NOW);

    expect(summary).toEqual({ activeAlerts: 5, symbolsQuoted: 1, iposFetched: 0, notified: 1, skippedNoData: 2, errors: 1 });
  });
});

describe('cycle scaling and memoization (#659)', () => {
  it('loads holdings once per user and company once per symbol across multiple fired alerts', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({ id: 'a1', userId: 'u1', symbol: 'RELIANCE', params: { direction: 'above', threshold: 100 } }),
      alert({ id: 'a2', userId: 'u1', symbol: 'RELIANCE', params: { direction: 'above', threshold: 150 } }),
      alert({ id: 'a3', userId: 'u1', symbol: 'RELIANCE', params: { direction: 'above', threshold: 180 } }),
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 200)]);
    getCompany.mockResolvedValue({ name: 'Reliance Industries' });
    listHoldings.mockResolvedValue([{ symbol: 'RELIANCE', quantity: 5, avgPrice: 150 }]);

    const summary = await evaluateAlerts(NOW);

    expect(summary.notified).toBe(3);
    expect(getCompany).toHaveBeenCalledTimes(1);
    expect(listHoldings).toHaveBeenCalledTimes(1);
  });

  it('reuses holdings loaded for portfolio alerts when preparing alert emails', async () => {
    listActiveAlerts.mockResolvedValue([
      alert({
        id: 'p1',
        userId: 'u1',
        type: 'portfolio_pnl',
        symbol: null,
        params: { metric: 'total_value', direction: 'above', threshold: 100 },
      }),
      alert({ id: 'a1', userId: 'u1', symbol: 'RELIANCE', params: { direction: 'above', threshold: 100 } }),
    ]);
    getQuotes.mockResolvedValue([quote('RELIANCE', 200)]);
    getCompany.mockResolvedValue({ name: 'Reliance Industries' });
    listHoldings.mockResolvedValue([{ symbol: 'RELIANCE', quantity: 5, avgPrice: 150 }]);

    const summary = await evaluateAlerts(NOW);

    expect(summary.notified).toBe(2);
    expect(listHoldings).toHaveBeenCalledTimes(1);
  });

  it('evaluates 1,000 synthetic alerts with bounded concurrency', async () => {
    const manyAlerts = Array.from({ length: 1000 }, (_, i) =>
      alert({ id: `a${i}`, userId: `u${i % 20}`, symbol: 'RELIANCE', params: { direction: 'above', threshold: 100 } })
    );
    listActiveAlerts.mockResolvedValue(manyAlerts);
    getQuotes.mockResolvedValue([quote('RELIANCE', 200)]);
    getCompany.mockResolvedValue({ name: 'Reliance Industries' });
    listHoldings.mockResolvedValue([]);

    let inFlight = 0;
    let peakInFlight = 0;
    deliverNotification.mockImplementation(async () => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return {};
    });

    const summary = await evaluateAlerts(NOW);

    expect(summary.activeAlerts).toBe(1000);
    expect(summary.notified).toBe(1000);
    expect(summary.errors).toBe(0);
    expect(getCompany).toHaveBeenCalledTimes(1);
    expect(listHoldings).toHaveBeenCalledTimes(20);
    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(8);
  });

  it('stops starting new alerts once the time budget is exhausted and reports deferred', async () => {
    const manyAlerts = Array.from({ length: 10 }, (_, i) =>
      alert({ id: `b${i}`, userId: 'u1', symbol: 'RELIANCE', params: { direction: 'above', threshold: 100 } })
    );
    listActiveAlerts.mockResolvedValue(manyAlerts);
    getQuotes.mockResolvedValue([quote('RELIANCE', 200)]);
    getCompany.mockResolvedValue({ name: 'Reliance Industries' });
    listHoldings.mockResolvedValue([]);

    let ticks = 0;
    const summary = await evaluateAlerts(NOW, {
      budgetMs: 25,
      clock: () => {
        ticks += 1;
        return ticks <= 3 ? 0 : 100;
      },
    });

    expect(summary.activeAlerts).toBe(10);
    expect(summary.notified).toBeGreaterThanOrEqual(1);
    expect(summary.deferred).toBeGreaterThan(0);
    expect((summary.notified ?? 0) + (summary.deferred ?? 0)).toBe(10);
  });
});

describe('a quote that did not trade today (#1046)', () => {
  // A market holiday or 09:15 before the first trade: the quote still carries the last session's price and move.
  const HOLIDAY = new Date('2026-09-08T06:00:00.000Z');
  const lastSession = { ...quote('RELIANCE', 1500), change_pct: '-6', week52_high: '1500', as_of: '2026-09-07T10:00:00.000Z' };
  const saysToday: Array<Partial<Alert>> = [
    { type: 'price_threshold', params: { direction: 'above', threshold: 1000 } },
    { type: 'percent_move', params: { direction: 'down', pct: 5 } },
    { type: 'week52_breach', params: { edge: 'high' } },
    { type: 'trailing_stop', params: { trailPct: 10 }, peakPrice: 2000 },
  ];

  it.each(saysToday)('does not fire $type, whose message says "today"', async (over) => {
    listActiveAlerts.mockResolvedValue([alert(over)]);
    getQuotes.mockResolvedValue([lastSession]);

    expect(await evaluateAlerts(HOLIDAY)).toMatchObject({ notified: 0, skippedNoData: 1, errors: 0 });
    expect(deliverNotification).not.toHaveBeenCalled();
  });

  it.each(saysToday)('does not fire $type on a quote with no time (#1052)', async (over) => {
    listActiveAlerts.mockResolvedValue([alert(over)]);
    getQuotes.mockResolvedValue([{ ...lastSession, as_of: null }]);

    expect(await evaluateAlerts(HOLIDAY)).toMatchObject({ notified: 0, skippedNoData: 1, errors: 0 });
    expect(deliverNotification).not.toHaveBeenCalled();
  });

  it('judges the day by the IST calendar, not UTC', async () => {
    listActiveAlerts.mockResolvedValue([alert(saysToday[1])]);
    // 00:30 IST on the 8th is still the 7th in UTC; the trade and the check are the same IST day.
    getQuotes.mockResolvedValue([{ ...lastSession, as_of: '2026-09-07T19:00:00.000Z' }]);

    expect(await evaluateAlerts(HOLIDAY)).toMatchObject({ notified: 1 });
  });
});
