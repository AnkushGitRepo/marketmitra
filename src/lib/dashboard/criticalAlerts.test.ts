import { describe, expect, it } from 'vitest';
import { alertSeverity, selectCriticalAlerts, type AlertLike } from './criticalAlerts';

const NOW = new Date('2027-01-01T12:00:00Z');

function makeAlert(overrides: Partial<AlertLike> = {}): AlertLike {
  return {
    id: 'a1',
    kind: 'alert',
    title: 'Alert triggered',
    read: false,
    createdAt: new Date('2027-01-01T10:00:00Z'),
    meta: {},
    ...overrides,
  };
}

describe('alertSeverity (#715)', () => {
  it('marks stop-loss and drawdown alerts as critical', () => {
    expect(alertSeverity(makeAlert({ meta: { alertType: 'trailing_stop' } }))).toBe('critical');
    expect(alertSeverity(makeAlert({ meta: { alertType: 'cumulative_drawdown' } }))).toBe('critical');
  });

  it('marks BIG MOVE drops as critical even for the "moved -X% today" title format', () => {
    expect(
      alertSeverity(makeAlert({ title: 'TCS moved -8.50% today', meta: { alertType: 'percent_move' } }))
    ).toBe('critical');
    expect(
      alertSeverity(makeAlert({ title: 'TCS moved -5.0% today', meta: { alertType: 'percent_move', observedValue: -5 } }))
    ).toBe('critical');
    expect(
      alertSeverity(makeAlert({ title: 'TCS sharp drop', meta: { alertType: 'percent_move', direction: 'down' } }))
    ).toBe('critical');
  });

  it('marks BIG MOVE gains as warning', () => {
    expect(
      alertSeverity(makeAlert({ title: 'TCS moved +8.50% today', meta: { alertType: 'percent_move', observedValue: 8.5, direction: 'up' } }))
    ).toBe('warning');
  });

  it('uses meta.direction before falling back to title words for price targets and 52-week breaches', () => {
    expect(
      alertSeverity(makeAlert({ title: 'INFY ₹1,400', meta: { alertType: 'price_threshold', direction: 'below' } }))
    ).toBe('critical');
    expect(
      alertSeverity(makeAlert({ title: 'INFY ₹1,800', meta: { alertType: 'price_threshold', direction: 'above' } }))
    ).toBe('warning');
    expect(
      alertSeverity(makeAlert({ title: 'INFY fell to ₹1,400', meta: { alertType: 'price_threshold' } }))
    ).toBe('critical');
    expect(
      alertSeverity(makeAlert({ title: 'INFY near its 52-week low', meta: { alertType: 'week52_breach', direction: 'below' } }))
    ).toBe('critical');
    expect(
      alertSeverity(makeAlert({ title: 'INFY near its 52-week high', meta: { alertType: 'week52_breach', direction: 'above' } }))
    ).toBe('warning');
  });

  it('keeps other alert types as warning', () => {
    expect(alertSeverity(makeAlert({ title: 'TCS P/E is 20.0', meta: { alertType: 'valuation_pe' } }))).toBe('warning');
  });
});

describe('selectCriticalAlerts', () => {
  it('filters to last 7 days, excludes non-alert notices, and orders unread first then newest', () => {
    const items = [
      makeAlert({ id: 'old', createdAt: new Date('2026-12-20T00:00:00Z') }),
      makeAlert({ id: 'sys', kind: 'system', createdAt: NOW }),
      makeAlert({ id: 'read-new', read: true, createdAt: new Date('2027-01-01T11:00:00Z') }),
      makeAlert({ id: 'unread-old', read: false, createdAt: new Date('2026-12-30T00:00:00Z') }),
      makeAlert({ id: 'unread-new', read: false, createdAt: new Date('2027-01-01T09:00:00Z') }),
    ];
    expect(selectCriticalAlerts(items, NOW, 3).map((a) => a.id)).toEqual(['unread-new', 'unread-old', 'read-new']);
  });
});
