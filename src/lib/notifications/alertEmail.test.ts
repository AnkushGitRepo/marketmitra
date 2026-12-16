import { describe, expect, it } from 'vitest';
import { renderDesignedAlert } from './alertEmail';
import type { NotificationPayload } from './types';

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

  it('returns null without usable data, so the plain email is sent', () => {
    expect(renderDesignedAlert({ ...payload, meta: {} }, 'https://app.example', undefined)).toBeNull();
    expect(renderDesignedAlert({ ...payload, meta: { email: { ...email, type: 'NOPE' } } }, 'https://app.example', undefined)).toBeNull();
  });
});
