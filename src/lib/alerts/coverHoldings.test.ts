import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Alert } from './types';

const m = vi.hoisted(() => ({
  listHoldings: vi.fn<(userId: string) => Promise<{ symbol: string }[]>>(),
  listAlerts: vi.fn<(userId: string) => Promise<Alert[]>>(),
  createAlert: vi.fn<(userId: string, input: { type: string; symbol: string }) => Promise<unknown>>(),
  isPriceableSymbol: vi.fn<(symbol: string) => Promise<boolean>>(),
  getPreferences: vi.fn<(userId: string) => Promise<unknown>>(),
  getAutoGuardrailsEnabled: vi.fn(async () => false),
  deliverNotification: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  logEvent: vi.fn(async () => undefined),
  takeCoverLock: vi.fn<(userId: string) => Promise<boolean>>(),
  releaseCoverLock: vi.fn<(userId: string) => Promise<void>>(),
}));
vi.mock('@/lib/holdings', () => ({ listHoldings: m.listHoldings }));
vi.mock('./store', () => ({ listAlerts: m.listAlerts, createAlert: m.createAlert, MAX_ALERTS_PER_USER: 100 }));
vi.mock('./symbolCheck', () => ({ isPriceableSymbol: m.isPriceableSymbol }));
vi.mock('./coverLock', () => ({ takeCoverLock: m.takeCoverLock, releaseCoverLock: m.releaseCoverLock }));
vi.mock('@/lib/preferences/store', () => ({ getPreferences: m.getPreferences }));
vi.mock('@/lib/userSettings', () => ({ getAutoGuardrailsEnabled: m.getAutoGuardrailsEnabled }));
vi.mock('@/lib/mitra/activityLog', () => ({ logMitraAction: vi.fn() }));
vi.mock('@/lib/notifications/deliver', () => ({ deliverNotification: m.deliverNotification, resolveChannels: vi.fn() }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: m.logEvent }));

import { coverHoldings, getCoverage } from './coverHoldings';

const held = (...symbols: string[]) => symbols.map((symbol) => ({ symbol }));

beforeEach(() => {
  vi.clearAllMocks();
  m.listHoldings.mockResolvedValue(held('TCS', 'INFY'));
  m.listAlerts.mockResolvedValue([]);
  m.createAlert.mockResolvedValue({});
  m.isPriceableSymbol.mockResolvedValue(true);
  m.getPreferences.mockResolvedValue({ onboarding: { riskProfile: null } });
  m.deliverNotification.mockResolvedValue({});
  m.takeCoverLock.mockResolvedValue(true);
  m.releaseCoverLock.mockResolvedValue(undefined);
});

describe('getCoverage', () => {
  it('splits uncovered holdings into those that can and cannot be priced, with the default percentages', async () => {
    m.isPriceableSymbol.mockImplementation(async (s) => s !== 'INFY');
    expect(await getCoverage('u1')).toEqual({
      symbols: ['TCS'],
      unpriceable: ['INFY'],
      trailPct: 10,
      drawdownPct: 15,
      windowSessions: 4,
      roomFor: 50,
      maxAlerts: 100,
    });
    expect(m.createAlert).not.toHaveBeenCalled();
  });

  it('uses the chosen risk profile', async () => {
    m.getPreferences.mockResolvedValue({ onboarding: { riskProfile: 'aggressive' } });
    expect(await getCoverage('u1')).toMatchObject({ trailPct: 15, drawdownPct: 30 });
  });
});

describe('coverHoldings', () => {
  it('adds the default pair with the auto setting off, without touching it, and records one in-app summary', async () => {
    const result = await coverHoldings('u1', ['TCS', 'INFY']);
    expect(result).toEqual({ status: 'done', added: ['TCS', 'INFY'], partial: [], failed: [], overLimit: [], unpriceable: [], alertsCreated: 4 });
    expect(m.createAlert.mock.calls.map((c) => `${c[1].symbol}:${c[1].type}`)).toEqual([
      'TCS:trailing_stop',
      'TCS:cumulative_drawdown',
      'INFY:trailing_stop',
      'INFY:cumulative_drawdown',
    ]);
    expect(m.createAlert.mock.calls[0]![1]).toMatchObject({ rearm: true, cooldownMinutes: 240, source: 'user' });
    expect(m.deliverNotification).toHaveBeenCalledOnce();
    expect(m.deliverNotification.mock.calls[0]).toHaveLength(2); // no channels: in-app only
    expect(m.releaseCoverLock).toHaveBeenCalledWith('u1');
  });

  it('adds only what was asked for and is still uncovered', async () => {
    m.listHoldings.mockResolvedValue(held('TCS', 'INFY', 'SBIN'));
    m.listAlerts.mockResolvedValue([{ type: 'trailing_stop', symbol: 'TCS', status: 'active', params: {} } as Alert]);
    expect(await coverHoldings('u1', ['tcs', 'infy', 'NOTHELD'])).toMatchObject({ added: ['INFY'], alertsCreated: 2 });
  });

  it('creates and announces nothing when everything is already covered', async () => {
    expect(await coverHoldings('u1', ['NOTHELD'])).toMatchObject({ added: [], alertsCreated: 0 });
    expect(m.createAlert).not.toHaveBeenCalled();
    expect(m.deliverNotification).not.toHaveBeenCalled();
  });

  it('does nothing while another request holds the lock', async () => {
    m.takeCoverLock.mockResolvedValue(false);
    expect(await coverHoldings('u1', ['TCS'])).toEqual({ status: 'busy' });
    expect(m.createAlert).not.toHaveBeenCalled();
    expect(m.releaseCoverLock).not.toHaveBeenCalled();
  });

  it('reports what the alert limit left out', async () => {
    m.listAlerts.mockResolvedValue(Array.from({ length: 98 }, () => ({ type: 'ipo', symbol: null, status: 'active' }) as Alert));
    expect(await coverHoldings('u1', ['TCS', 'INFY'])).toMatchObject({ added: ['TCS'], overLimit: ['INFY'] });
  });

  it('reports partial and failed symbols and carries on', async () => {
    m.listHoldings.mockResolvedValue(held('TCS', 'INFY', 'SBIN'));
    m.createAlert.mockImplementation(async (_u, input) => {
      if (input.symbol === 'INFY' || (input.symbol === 'TCS' && input.type === 'cumulative_drawdown')) throw new Error('db');
      return {};
    });
    expect(await coverHoldings('u1', ['TCS', 'INFY', 'SBIN'])).toMatchObject({ added: ['SBIN'], partial: ['TCS'], failed: ['INFY'], alertsCreated: 3 });
    expect(m.logEvent).toHaveBeenCalled();
  });

  it('still answers when the summary cannot be recorded', async () => {
    m.deliverNotification.mockRejectedValue(new Error('db'));
    expect(await coverHoldings('u1', ['TCS'])).toMatchObject({ status: 'done', added: ['TCS'] });
  });

  it('releases the lock when reading fails', async () => {
    m.listHoldings.mockRejectedValue(new Error('db'));
    await expect(coverHoldings('u1', ['TCS'])).rejects.toThrow('db');
    expect(m.releaseCoverLock).toHaveBeenCalled();
  });
});
