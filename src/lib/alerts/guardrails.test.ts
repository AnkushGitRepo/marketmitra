import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Alert } from './types';

const { createAlert, listAlerts, getAutoGuardrailsEnabled, logMitraAction, deliverNotification, resolveChannels } =
  vi.hoisted(() => ({
    createAlert: vi.fn<(...args: unknown[]) => Promise<Alert>>(),
    listAlerts: vi.fn<(...args: unknown[]) => Promise<Alert[]>>(),
    getAutoGuardrailsEnabled: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
    logMitraAction: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
    deliverNotification: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
    resolveChannels: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
  }));

const getPreferences = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ onboarding: { riskProfile: null } })));
vi.mock('@/lib/preferences/store', () => ({ getPreferences }));
const isPriceableSymbol = vi.hoisted(() => vi.fn<(symbol: string) => Promise<boolean>>());
vi.mock('./symbolCheck', () => ({ isPriceableSymbol }));
const hasPriceHistory = vi.hoisted(() => vi.fn<(symbol: string) => Promise<boolean>>());
vi.mock('./priceHistory', () => ({ hasPriceHistory }));
vi.mock('./store', () => ({ createAlert, listAlerts }));
vi.mock('@/lib/userSettings', () => ({ getAutoGuardrailsEnabled }));
vi.mock('@/lib/mitra/activityLog', () => ({ logMitraAction }));
vi.mock('@/lib/notifications/deliver', () => ({ deliverNotification, resolveChannels }));

import { createGuardrailAlertsForHolding } from './guardrails';

const NOW = new Date('2026-09-29T06:00:00.000Z');

function fakeAlert(over: Partial<Alert>): Alert {
  return {
    id: 'a1',
    userId: 'u1',
    type: 'trailing_stop',
    symbol: 'RELIANCE',
    params: { trailPct: 10 },
    note: null,
    status: 'active',
    rearm: true,
    cooldownMinutes: 240,
    armed: true,
    cooldownUntil: null,
    lastEvaluatedAt: null,
    triggeredAt: null,
    lastObservedValue: null,
    sentKeys: null,
    peakPrice: null,
    source: 'auto_guardrail',
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  getAutoGuardrailsEnabled.mockResolvedValue(true);
  isPriceableSymbol.mockResolvedValue(true);
  hasPriceHistory.mockResolvedValue(true);
  listAlerts.mockResolvedValue([]);
  createAlert.mockImplementation(async (...args: unknown[]) => {
    const input = args[1] as { type: Alert['type'] };
    return fakeAlert({ id: input.type === 'trailing_stop' ? 'ts1' : 'cd1', type: input.type });
  });
});

describe('createGuardrailAlertsForHolding', () => {
  it('creates and announces nothing for a symbol that can never be priced (#1016)', async () => {
    isPriceableSymbol.mockResolvedValue(false);
    expect(await createGuardrailAlertsForHolding('u1', 'nosuch')).toEqual([]);
    expect(isPriceableSymbol).toHaveBeenCalledWith('NOSUCH');
    expect(createAlert).not.toHaveBeenCalled();
    expect(deliverNotification).not.toHaveBeenCalled();
  });

  it('creates and announces only the trailing stop where there is no daily price history (#1076)', async () => {
    hasPriceHistory.mockResolvedValue(false);

    const created = await createGuardrailAlertsForHolding('u1', 'goldbees');

    expect(hasPriceHistory).toHaveBeenCalledWith('GOLDBEES');
    expect(created.map((a) => a.type)).toEqual(['trailing_stop']);
    expect(createAlert).toHaveBeenCalledOnce();
    expect(logMitraAction).toHaveBeenCalledOnce();
    const [, payload] = deliverNotification.mock.calls[0] as [string, { title: string; body: string }];
    expect(payload.title).toBe('Guardrail alert set up for GOLDBEES');
    expect(payload.body).toContain('10% trailing stop.');
    expect(payload.body).toContain('no daily price history');
    expect(payload.body).not.toContain('15%');
  });

  it('creates a trailing_stop + cumulative_drawdown pair, logs both, and notifies once', async () => {
    const created = await createGuardrailAlertsForHolding('u1', 'reliance');

    expect(created).toHaveLength(2);
    expect(createAlert).toHaveBeenCalledTimes(2);
    expect(createAlert.mock.calls.map((c) => (c[1] as { type: string }).type).sort()).toEqual(
      ['cumulative_drawdown', 'trailing_stop'].sort()
    );
    // symbol is uppercased regardless of how the caller passed it
    for (const call of createAlert.mock.calls) {
      expect((call[1] as { symbol: string }).symbol).toBe('RELIANCE');
      expect((call[1] as { source: string }).source).toBe('auto_guardrail');
    }
    expect(logMitraAction).toHaveBeenCalledTimes(2);
    for (const call of logMitraAction.mock.calls) {
      const arg = call[0] as { reason: string; source: string; action: string };
      expect(arg.action).toBe('alert_created');
      expect(arg.source).toBe('auto_guardrail');
      expect(arg.reason.length).toBeGreaterThan(0);
    }
    expect(deliverNotification).toHaveBeenCalledOnce();
    const [userId, payload] = deliverNotification.mock.calls[0] as [string, { kind: string; body: string }];
    expect(userId).toBe('u1');
    expect(payload.kind).toBe('system');
    expect(payload.body).toContain('RELIANCE');
  });

  it('does nothing when the user has turned auto-guardrails off', async () => {
    getAutoGuardrailsEnabled.mockResolvedValue(false);

    const created = await createGuardrailAlertsForHolding('u1', 'RELIANCE');

    expect(created).toEqual([]);
    expect(createAlert).not.toHaveBeenCalled();
    expect(deliverNotification).not.toHaveBeenCalled();
  });

  it('never throws — a guardrail-creation failure returns an empty array instead of blocking the caller', async () => {
    createAlert.mockRejectedValue(new Error('db down'));

    await expect(createGuardrailAlertsForHolding('u1', 'RELIANCE')).resolves.toEqual([]);
  });
  it('uses the chosen risk profile for the alert percentages, and the original defaults when none is chosen', async () => {
    createAlert.mockImplementation(async (_u, input) => fakeAlert({ type: (input as { type: Alert['type'] }).type }));
    getPreferences.mockResolvedValueOnce({ onboarding: { riskProfile: 'aggressive' } });
    await createGuardrailAlertsForHolding('u1', 'TCS');
    const params = createAlert.mock.calls.map((c) => (c[1] as { params: Record<string, number> }).params);
    expect(params[0]).toEqual({ trailPct: 15 });
    expect(params[1]).toMatchObject({ pct: 30 });

    createAlert.mockClear();
    await createGuardrailAlertsForHolding('u1', 'TCS');
    const legacy = createAlert.mock.calls.map((c) => (c[1] as { params: Record<string, number> }).params);
    expect(legacy[0]).toEqual({ trailPct: 10 });
    expect(legacy[1]).toMatchObject({ pct: 15 });
  });

  it('creates and announces nothing when the stock already has both default types (#1093)', async () => {
    listAlerts.mockResolvedValue([
      fakeAlert({ type: 'trailing_stop', status: 'paused' }),
      fakeAlert({ type: 'cumulative_drawdown', source: 'user', status: 'triggered', symbol: 'reliance' }),
    ]);

    expect(await createGuardrailAlertsForHolding('u1', 'RELIANCE')).toEqual([]);

    expect(listAlerts).toHaveBeenCalledWith('u1');
    expect(createAlert).not.toHaveBeenCalled();
    expect(logMitraAction).not.toHaveBeenCalled();
    expect(deliverNotification).not.toHaveBeenCalled();
  });

  it('adds only the missing default, and announces only that one (#1093)', async () => {
    listAlerts.mockResolvedValue([fakeAlert({ type: 'trailing_stop' })]);

    const created = await createGuardrailAlertsForHolding('u1', 'RELIANCE');

    expect(created.map((a) => a.type)).toEqual(['cumulative_drawdown']);
    expect(createAlert).toHaveBeenCalledOnce();
    expect(logMitraAction).toHaveBeenCalledOnce();
    const [, payload] = deliverNotification.mock.calls[0] as [string, { title: string; body: string }];
    expect(payload.title).toBe('Guardrail alert set up for RELIANCE');
    expect(payload.body).toContain('15% / 4-session drawdown watch');
    expect(payload.body).not.toContain('trailing stop');
    expect(payload.body).not.toContain('no daily price history');
  });

  it("is not stopped by another stock's alerts or by other alert types (#1093)", async () => {
    listAlerts.mockResolvedValue([fakeAlert({ symbol: 'TCS' }), fakeAlert({ type: 'price_threshold' })]);

    expect(await createGuardrailAlertsForHolding('u1', 'RELIANCE')).toHaveLength(2);
  });

  it('creates nothing when the existing alerts cannot be read (#1093)', async () => {
    listAlerts.mockRejectedValue(new Error('db down'));

    await expect(createGuardrailAlertsForHolding('u1', 'RELIANCE')).resolves.toEqual([]);
    expect(createAlert).not.toHaveBeenCalled();
  });
});
