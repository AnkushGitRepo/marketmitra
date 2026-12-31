import { describe, expect, it, vi } from 'vitest';
import { renderDesignedAlert } from './alertEmail';
import type { NotificationKind, NotificationPayload } from './types';

// The renderer records failures in the event log, which needs a database.
vi.mock('@/lib/system/eventLog', () => ({ logEvent: vi.fn(async () => {}) }));

const email = {
  type: 'STOP-LOSS',
  direction: 'down',
  stockName: 'Tata Consultancy Services',
  ticker: 'TCS',
  exchange: 'NSE',
  triggeredAt: '2:41 PM IST',
  currentPrice: '₹2,562.10',
  priceLabel: 'at 2:41 PM',
  changePct: '2.58%',
  changePeriod: 'today',
  triggerLabel: 'Stop-loss level',
  triggerLevel: '₹2,600',
  holdingImpact: '₹679',
  holdingDetail: 'lower today, on 10 shares',
};
const payload: NotificationPayload = { kind: 'alert', title: 'TCS fell', body: 'Your stop-loss was reached.', href: '/stock/TCS', meta: { email } };

describe('renderDesignedAlert', () => {
  it('renders the designed template with app links', () => {
    const mail = renderDesignedAlert(payload, 'https://app.example', undefined);
    expect(mail?.html).toContain('Manrope');
    expect(mail?.html).toContain('https://app.example/stock/TCS');
    expect(mail?.html).toContain('Your holding');
    expect(mail?.text).toContain('Your stop-loss was reached.');
  });

  it('drops the holding block when there is no holding', () => {
    const mail = renderDesignedAlert({ ...payload, meta: { email: { ...email, holdingImpact: '', holdingDetail: '' } } }, 'https://app.example', undefined);
    expect(mail?.html).not.toContain('Your holding');
  });

  it('falls back to the designed notice, not the plain email, when the stock data is unusable', () => {
    for (const meta of [{}, { email: { ...email, type: 'NOPE' } }]) {
      const mail = renderDesignedAlert({ ...payload, meta }, 'https://app.example', undefined);
      expect(mail?.html).toContain('Manrope');
      expect(mail?.html).toContain('TCS fell');
      expect(mail?.html).toContain('Your stop-loss was reached.');
    }
  });
});

describe('renderDesignedAlert: notifications that are not a stock alert', () => {
  const base = { title: 'Zomato IPO opens today', body: 'Price band ₹72–76.\nLot size 195 shares.', href: '/ipos/zomato' };
  const kinds: NotificationKind[] = ['alert', 'ipo', 'insight', 'system'];

  it.each(kinds)('renders a %s as a designed email', (kind) => {
    const mail = renderDesignedAlert({ kind, ...base }, 'https://app.example', undefined);
    expect(mail).not.toBeNull();
    expect(mail?.html).toContain('Manrope');
    expect(mail?.html).toContain('mm-card');
    expect(mail?.subject).toContain('Zomato IPO opens today');
    expect(mail?.html).toContain('https://app.example/ipos/zomato');
    expect(mail?.text).toContain('Lot size 195 shares.');
  });

  it('labels each kind and links management to the right page', () => {
    const ipo = renderDesignedAlert({ kind: 'ipo', ...base }, 'https://app.example', undefined);
    expect(ipo?.html).toContain('IPO');
    expect(ipo?.html).toContain('https://app.example/alerts');
    const system = renderDesignedAlert({ kind: 'system', ...base }, 'https://app.example', undefined);
    expect(system?.html).toContain('NOTICE');
    expect(system?.html).toContain('https://app.example/settings#notifications');
  });

  it('writes one paragraph per line of the body and tolerates an empty body', () => {
    const mail = renderDesignedAlert({ kind: 'ipo', ...base }, 'https://app.example', undefined);
    expect(mail?.html).toContain('Price band ₹72–76.');
    expect(mail?.html).toContain('Lot size 195 shares.');
    expect(renderDesignedAlert({ kind: 'ipo', ...base, body: '' }, 'https://app.example', undefined)).not.toBeNull();
  });

  it('escapes markup in the title and body', () => {
    const mail = renderDesignedAlert({ kind: 'alert', title: '<script>x()</script>', body: '<img src=x onerror=y>' }, 'https://app.example', undefined);
    expect(mail?.html).not.toContain('<script>x()');
    expect(mail?.html).not.toContain('<img src=x');
  });

  it('shows the time in IST from the clock it is given', () => {
    const mail = renderDesignedAlert({ kind: 'ipo', ...base }, 'https://app.example', undefined, new Date('2026-12-23T09:11:00Z'));
    expect(mail?.html).toContain('2:41 PM IST');
  });

  it('falls back to the app home when there is no link', () => {
    const mail = renderDesignedAlert({ kind: 'system', title: 'Hello', body: 'x' }, 'https://app.example', undefined);
    expect(mail?.html).toContain('href="https://app.example"');
  });
});
