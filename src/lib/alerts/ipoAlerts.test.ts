import { describe, expect, it } from 'vitest';
import type { Ipo } from '@/lib/dashboard/iposApi';
import { evaluateIpoAlert, evaluateIpoWatch } from './ipoAlerts';
import { buildIpoAlertPayload, buildIpoWatchPayload } from './payloads';
import type { IpoAlertParams, IpoWatchParams } from './types';

const ipo = (over: Partial<Ipo>): Ipo => ({
  slug: 'acme-ipo',
  name: 'Acme',
  source_url: null,
  category: 'mainboard',
  status: 'upcoming',
  price: 100,
  ipo_size_cr: 500,
  lot_size: 10,
  rating: 3,
  subscription_times: null,
  anchor: true,
  gmp: null,
  gmp_pct: null,
  gmp_low: null,
  gmp_high: null,
  gmp_updated_at: null,
  open_date: null,
  close_date: null,
  allotment_date: null,
  listing_date: null,
  source_tier: 'tier3_ipo_aggregator',
  fetched_at: '2026-09-10T00:00:00Z',
  ...over,
});

const TODAY = '2026-09-10';

describe('evaluateIpoAlert', () => {
  it('null when the IPO is not in the list', () => {
    expect(evaluateIpoAlert({ ipoSlug: 'x', trigger: 'opens' }, undefined, TODAY)).toBeNull();
  });

  it('opens: fires only on the open date', () => {
    const p: IpoAlertParams = { ipoSlug: 'acme-ipo', trigger: 'opens' };
    expect(evaluateIpoAlert(p, ipo({ open_date: TODAY }), TODAY)?.triggered).toBe(true);
    expect(evaluateIpoAlert(p, ipo({ open_date: '2026-09-11' }), TODAY)?.triggered).toBe(false);
    expect(evaluateIpoAlert(p, ipo({ open_date: null }), TODAY)).toBeNull();
  });

  it('last_day: fires on the close date', () => {
    const p: IpoAlertParams = { ipoSlug: 'acme-ipo', trigger: 'last_day' };
    expect(evaluateIpoAlert(p, ipo({ close_date: TODAY }), TODAY)?.triggered).toBe(true);
    expect(evaluateIpoAlert(p, ipo({ close_date: '2026-09-09' }), TODAY)?.triggered).toBe(false);
  });

  it('allotment_listing: fires on allotment OR listing day', () => {
    const p: IpoAlertParams = { ipoSlug: 'acme-ipo', trigger: 'allotment_listing' };
    expect(evaluateIpoAlert(p, ipo({ allotment_date: TODAY }), TODAY)?.triggered).toBe(true);
    expect(evaluateIpoAlert(p, ipo({ listing_date: TODAY, allotment_date: '2026-09-08' }), TODAY)?.triggered).toBe(true);
    expect(evaluateIpoAlert(p, ipo({ allotment_date: '2026-09-08', listing_date: '2026-09-12' }), TODAY)?.triggered).toBe(false);
  });

  it('gmp_threshold: crossing on a premium only; null when GMP unknown', () => {
    const p: IpoAlertParams = { ipoSlug: 'acme-ipo', trigger: 'gmp_threshold', gmpThresholdPct: 20 };
    expect(evaluateIpoAlert(p, ipo({ gmp_pct: 25 }), TODAY)?.triggered).toBe(true);
    expect(evaluateIpoAlert(p, ipo({ gmp_pct: -30 }), TODAY)?.triggered).toBe(false); // a discount is not a premium
    expect(evaluateIpoAlert({ ...p, gmpThresholdPct: undefined, gmpThresholdAbs: 50 }, ipo({ gmp: -60 }), TODAY)?.triggered).toBe(false);
    expect(evaluateIpoAlert(p, ipo({ gmp_pct: 10 }), TODAY)?.triggered).toBe(false);
    expect(evaluateIpoAlert(p, ipo({ gmp_pct: null, gmp: null }), TODAY)).toBeNull();
  });
});

describe('evaluateIpoWatch', () => {
  const watch = (over: Partial<IpoWatchParams> = {}): IpoWatchParams => ({
    triggers: { opens: true, lastDay: true, allotmentListing: true },
    ipoType: 'all',
    ...over,
  });

  it('fires per (slug, subkey) and records the keys', () => {
    const ipos = [
      ipo({ slug: 'a-ipo', open_date: TODAY }),
      ipo({ slug: 'b-ipo', close_date: TODAY }),
      ipo({ slug: 'c-ipo', allotment_date: TODAY, listing_date: TODAY }),
    ];
    const { hits, keptKeys } = evaluateIpoWatch(watch(), ipos, [], TODAY);
    expect(hits.map((h) => h.key).sort()).toEqual(
      ['a-ipo:opens', 'b-ipo:last_day', 'c-ipo:allotment', 'c-ipo:listing'].sort()
    );
    expect(new Set(keptKeys)).toEqual(new Set(hits.map((h) => h.key)));
  });

  it('fires the grey-market trigger only for an issue still open or upcoming, and only for a premium', () => {
    const params = watch({ triggers: { opens: false, lastDay: false, allotmentListing: false }, gmpThresholdPct: 20 });
    const ipos = [
      ipo({ slug: 'live-ipo', status: 'open', open_date: '2026-09-08', close_date: '2026-09-12', gmp_pct: 25 }),
      ipo({ slug: 'old-ipo', status: 'closed', close_date: '2026-09-01', gmp_pct: 40 }),
      ipo({ slug: 'done-ipo', status: 'listed', listing_date: '2026-09-05', gmp_pct: 40 }),
      ipo({ slug: 'cold-ipo', status: 'open', open_date: '2026-09-08', close_date: '2026-09-12', gmp_pct: -30 }),
    ];
    const { hits } = evaluateIpoWatch(params, ipos, [], TODAY);
    expect(hits.map((h) => h.key)).toEqual(['live-ipo:gmp']);
  });

  it('does not re-fire keys already in sentKeys', () => {
    const ipos = [ipo({ slug: 'a-ipo', open_date: TODAY })];
    const { hits } = evaluateIpoWatch(watch(), ipos, ['a-ipo:opens'], TODAY);
    expect(hits).toEqual([]);
  });

  it('prunes sentKeys for IPOs no longer in the list', () => {
    const ipos = [ipo({ slug: 'a-ipo' })];
    const { keptKeys } = evaluateIpoWatch(watch(), ipos, ['a-ipo:opens', 'gone-ipo:opens'], TODAY);
    expect(keptKeys).toEqual(['a-ipo:opens']);
  });

  it('respects the mainboard-only filter', () => {
    const ipos = [
      ipo({ slug: 'main-ipo', category: 'mainboard', open_date: TODAY }),
      ipo({ slug: 'sme-ipo', category: 'sme', open_date: TODAY }),
    ];
    const { hits } = evaluateIpoWatch(watch({ ipoType: 'mainboard' }), ipos, [], TODAY);
    expect(hits.map((h) => h.key)).toEqual(['main-ipo:opens']);
  });

  it('fires a GMP-threshold hit when configured', () => {
    const ipos = [ipo({ slug: 'a-ipo', gmp_pct: 40 })];
    const { hits } = evaluateIpoWatch(
      watch({ triggers: { opens: false, lastDay: false, allotmentListing: false }, gmpThresholdPct: 30 }),
      ipos,
      [],
      TODAY
    );
    expect(hits.map((h) => h.key)).toEqual(['a-ipo:gmp']);
  });
});

describe('a missed IST day does not lose an alert (#696)', () => {
  const open = { open_date: '2026-09-08', close_date: '2026-09-12', status: 'open' as const };
  const opens: IpoAlertParams = { ipoSlug: 'acme-ipo', trigger: 'opens' };
  const allot: IpoAlertParams = { ipoSlug: 'acme-ipo', trigger: 'allotment_listing' };
  const watch: IpoWatchParams = { triggers: { opens: true, lastDay: true, allotmentListing: true }, ipoType: 'all' };

  it('opens: fires while bidding is on, not on or after a later close date', () => {
    expect(evaluateIpoAlert(opens, ipo(open), TODAY)?.triggered).toBe(true);
    expect(evaluateIpoAlert(opens, ipo({ ...open, close_date: TODAY }), TODAY)?.triggered).toBe(false);
    expect(evaluateIpoAlert(opens, ipo({ ...open, close_date: '2026-09-09' }), TODAY)?.triggered).toBe(false);
    expect(evaluateIpoAlert(opens, ipo({ open_date: '2026-09-08', close_date: null }), TODAY)?.triggered).toBe(false);
    expect(evaluateIpoAlert(opens, ipo({ open_date: TODAY, close_date: TODAY }), TODAY)?.triggered).toBe(true);
    expect(evaluateIpoWatch(watch, [ipo(open)], [], TODAY).hits).toMatchObject([{ key: 'acme-ipo:opens', late: true }]);
  });

  it('allotment and listing: catches up one day, only for an alert that existed before the day', () => {
    for (const field of ['allotment_date', 'listing_date'] as const) {
      const row = ipo({ [field]: '2026-09-09' });
      expect(evaluateIpoAlert(allot, row, TODAY, '2026-09-01')?.triggered).toBe(true);
      expect(evaluateIpoAlert(allot, row, TODAY, '2026-09-09')?.triggered).toBe(false);
      expect(evaluateIpoAlert(allot, row, TODAY)?.triggered).toBe(false);
      expect(evaluateIpoAlert(allot, ipo({ [field]: '2026-09-08' }), TODAY, '2026-09-01')?.triggered).toBe(false);
      expect(evaluateIpoWatch(watch, [row], [], TODAY, '2026-09-01').hits).toMatchObject([{ late: true }]);
      expect(evaluateIpoWatch(watch, [row], [], TODAY, TODAY).hits).toEqual([]);
    }
  });

  it('does not catch up a day the alert has already fired for, so a repeating alert can re-arm', () => {
    const row = ipo({ allotment_date: '2026-09-09', listing_date: '2026-09-11' });
    expect(evaluateIpoAlert(allot, row, TODAY, '2026-09-01', '2026-09-09')?.triggered).toBe(false);
    expect(evaluateIpoAlert(allot, row, TODAY, '2026-09-01', '2026-09-05')?.triggered).toBe(true);
    expect(evaluateIpoAlert(allot, row, '2026-09-11', '2026-09-01', '2026-09-09')?.triggered).toBe(true);
  });

  it('an on-time hit is not marked late', () => {
    expect(evaluateIpoWatch(watch, [ipo({ open_date: TODAY })], [], TODAY).hits).toMatchObject([{ late: false }]);
  });
});

describe('IPO notification copy (#696)', () => {
  const row = ipo({ open_date: '2026-09-08', close_date: '2026-09-12', allotment_date: '2026-09-09' });

  it('never says "today" for a day that has passed', () => {
    expect(buildIpoWatchPayload({ key: 'k', ipo: row, kind: 'opens', late: true }).body).toBe('Acme IPO is open for subscription until 12 Sep.');
    expect(buildIpoWatchPayload({ key: 'k', ipo: row, kind: 'allotment', late: true }).body).toBe('Acme IPO allotment was on 9 Sep.');
    expect(buildIpoWatchPayload({ key: 'k', ipo: { ...row, listing_date: '2026-09-09' }, kind: 'listing', late: true }).body).toBe('Acme IPO listed on 9 Sep.');
    expect(buildIpoAlertPayload({ ipoSlug: 'acme-ipo', trigger: 'opens' }, row, TODAY).title).toBe('Acme — is open for subscription until 12 Sep');
    expect(buildIpoAlertPayload({ ipoSlug: 'acme-ipo', trigger: 'allotment_listing' }, row, TODAY).title).toBe('Acme — allotment was on 9 Sep');
  });

  it('states the direction of a grey-market premium alert', () => {
    expect(buildIpoWatchPayload({ key: 'k', ipo: row, kind: 'gmp', late: false }).body).toContain('is at or above your threshold');
    expect(buildIpoAlertPayload({ ipoSlug: 'acme-ipo', trigger: 'gmp_threshold' }, row, TODAY).title).toContain('at or above your threshold');
  });
});
