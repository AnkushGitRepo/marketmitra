// Pure IPO alert logic (ADR 0017). No I/O. `today` is an IST 'YYYY-MM-DD'
// string; IPO dates from fundamentals-api are date-only ISO strings.

import { ipoPhase } from '@/lib/dashboard/ipoFilters';
import { daysBetween } from '@/lib/dashboard/ipoView';
import type { Ipo } from '@/lib/dashboard/iposApi';
import type { EvalResult, IpoAlertParams, IpoTrigger, IpoWatchParams } from './types';

/** Whether bidding is on: the open day, or any later day before the closing day (ADR 0017). */
function opensDue(ipo: Ipo, today: string): boolean {
  if (!ipo.open_date) return false;
  return ipo.open_date === today || (ipo.open_date < today && ipo.close_date !== null && today < ipo.close_date);
}

/** Today, or yesterday when that day was missed. The catch-up (allotment and listing only) needs the alert's
 * settings to be older than the event, and the alert not to have fired on or since that day. */
function dayDue(date: string | null, today: string, setDay: string | undefined, firedDay?: string): boolean {
  if (date === null) return false;
  if (date === today) return true;
  if (firedDay !== undefined && firedDay >= date) return false;
  return daysBetween(date, today) === 1 && setDay !== undefined && setDay < date;
}

function crossesGmp(ipo: Ipo, pct: number | undefined, abs: number | undefined): boolean {
  // Signed on purpose: a discount is not a premium, however large.
  if (pct !== undefined && ipo.gmp_pct !== null) return ipo.gmp_pct >= pct;
  if (abs !== undefined && ipo.gmp !== null) return ipo.gmp >= abs;
  return false;
}

/**
 * A per-IPO alert (set from a row on the IPO page). `opens` fires while bidding
 * is on and the other date triggers allow one missed day (#696);
 * `gmp_threshold` is a crossing check. Returns null when
 * the IPO isn't in the current list or the relevant date is unknown —
 * caller must skip, never fire.
 */
export function evaluateIpoAlert(
  params: IpoAlertParams,
  ipo: Ipo | undefined,
  today: string,
  setDay?: string,
  firedDay?: string
): EvalResult | null {
  if (!ipo) return null;

  switch (params.trigger) {
    case 'opens':
      return ipo.open_date ? { triggered: opensDue(ipo, today), observedValue: 0 } : null;
    case 'last_day':
      return ipo.close_date ? { triggered: ipo.close_date === today, observedValue: 0 } : null;
    case 'allotment_listing': {
      // Without `firedDay` a repeating alert would stay true the day after and never re-arm for the listing.
      const hit = dayDue(ipo.allotment_date, today, setDay, firedDay) || dayDue(ipo.listing_date, today, setDay, firedDay);
      return ipo.allotment_date || ipo.listing_date ? { triggered: hit, observedValue: 0 } : null;
    }
    case 'gmp_threshold': {
      const observed = ipo.gmp_pct ?? ipo.gmp;
      if (observed === null) return null;
      return {
        triggered: crossesGmp(ipo, params.gmpThresholdPct, params.gmpThresholdAbs),
        observedValue: observed,
      };
    }
  }
}

export interface IpoWatchHit {
  /** `"<slug>:<subkey>"` — the idempotency key. */
  key: string;
  ipo: Ipo;
  /** What fired: 'opens' | 'last_day' | 'allotment' | 'listing' | 'gmp'. */
  kind: 'opens' | 'last_day' | 'allotment' | 'listing' | 'gmp';
  /** The event's day has passed, so the copy must not say "today". */
  late: boolean;
}

/**
 * The user's single standing IPO-watch subscription, evaluated against the
 * whole current IPO list. Returns the hits to notify (those whose key
 * isn't already in `sentKeys`) plus the pruned key set to persist (drops
 * keys for IPOs no longer in the list).
 */
export function evaluateIpoWatch(
  params: IpoWatchParams,
  ipos: Ipo[],
  sentKeys: string[],
  today: string,
  setDay?: string
): { hits: IpoWatchHit[]; keptKeys: string[] } {
  const sent = new Set(sentKeys);
  const liveSlugs = new Set(ipos.map((i) => i.slug));
  const keptKeys = sentKeys.filter((k) => liveSlugs.has(k.split(':')[0]));

  const hits: IpoWatchHit[] = [];
  const consider = (key: string, ipo: Ipo, kind: IpoWatchHit['kind'], late = false) => {
    if (!sent.has(key)) {
      hits.push({ key, ipo, kind, late });
      keptKeys.push(key);
    }
  };

  for (const ipo of ipos) {
    if (params.ipoType === 'mainboard' && ipo.category === 'sme') continue;

    if (params.triggers.opens && opensDue(ipo, today)) {
      consider(`${ipo.slug}:opens`, ipo, 'opens', ipo.open_date !== today);
    }
    if (params.triggers.lastDay && ipo.close_date === today) {
      consider(`${ipo.slug}:last_day`, ipo, 'last_day');
    }
    if (params.triggers.allotmentListing) {
      if (dayDue(ipo.allotment_date, today, setDay)) consider(`${ipo.slug}:allotment`, ipo, 'allotment', ipo.allotment_date !== today);
      if (dayDue(ipo.listing_date, today, setDay)) consider(`${ipo.slug}:listing`, ipo, 'listing', ipo.listing_date !== today);
    }
    // A premium on an issue that is still bidding. Closed and listed rows keep their last grey-market figure, and a
    // discount is not a premium that "crossed" the threshold.
    const live = ['open', 'upcoming'].includes(ipoPhase(ipo, today));
    if (live && params.gmpThresholdPct !== undefined && ipo.gmp_pct !== null && ipo.gmp_pct >= params.gmpThresholdPct) {
      consider(`${ipo.slug}:gmp`, ipo, 'gmp');
    }
  }

  return { hits, keptKeys };
}

/** Human labels for a per-IPO trigger, for notification copy. */
export const IPO_TRIGGER_LABELS: Record<IpoTrigger, string> = {
  opens: 'opens for subscription',
  last_day: 'closes today — last day to apply',
  allotment_listing: 'allotment / listing day',
  gmp_threshold: 'grey-market premium is at or above your threshold',
};
