import { describe, expect, it } from 'vitest';
import type { Ipo } from '@/lib/dashboard/iposApi';
import { buildAlertPayload, buildIpoAlertPayload, buildIpoWatchPayload, buildNavPayload } from './payloads';
import type { Alert } from './types';

const NOW = new Date('2026-12-28T06:00:00Z');

const baseAlert = (over: Partial<Alert>): Alert => ({
  id: 'a1',
  userId: 'u1',
  type: 'price_threshold',
  symbol: 'TCS',
  params: { direction: 'above', threshold: 3500 },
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

describe('alert payload builders (#659)', () => {
  it('formats price_threshold above and below alerts', () => {
    const out = buildAlertPayload(baseAlert({ params: { direction: 'below', threshold: 3000 } }), {
      triggered: true,
      observedValue: 2950,
    });
    expect(out.href).toBe('/stock/TCS');
    expect(out.title).toContain('TCS fell to');
    expect(out.body).toContain('stop-loss');
  });

  it('formats valuation_pe and portfolio_pnl alerts', () => {
    const pe = buildAlertPayload(baseAlert({ type: 'valuation_pe', params: { maxPe: 20 } }), {
      triggered: true,
      observedValue: 18.4,
    });
    expect(pe.title).toBe('TCS P/E is 18.4');

    const pnl = buildAlertPayload(
      baseAlert({
        type: 'portfolio_pnl',
        symbol: null,
        params: { metric: 'unrealized_pnl_pct', direction: 'above', threshold: 15 },
      }),
      { triggered: true, observedValue: 18.25 }
    );
    expect(pnl.href).toBe('/portfolio');
    expect(pnl.body).toContain('18.25%');
  });

  it('formats nav_threshold alerts with scheme link and date', () => {
    const nav = buildNavPayload(
      baseAlert({ type: 'nav_threshold', symbol: null }),
      { schemeCode: 122639, fundName: 'PPFAS Flexi Cap', direction: 'below', threshold: 80 },
      79.5,
      '2026-12-27'
    );
    expect(nav.href).toBe('/funds/122639');
    expect(nav.body).toContain('dated 2026-12-27');
  });

  it('formats ipo_watch and ipo payloads with unofficial GMP caveat', () => {
    const ipo = { slug: 'acme', name: 'Acme Ltd', gmp_pct: 12 } as Ipo;
    const watch = buildIpoWatchPayload({ key: 'acme:opens', ipo, kind: 'opens', late: false });
    expect(watch.href).toBe('/ipos');
    expect(watch.body).toContain('unofficial');

    const single = buildIpoAlertPayload({ ipoSlug: 'acme', trigger: 'gmp_threshold', gmpThresholdPct: 10 }, ipo);
    expect(single.body).toContain('unofficial grey-market estimate');
  });
});
