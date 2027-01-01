// Pure notification payload builders for alert evaluation (#659).

import { formatInr } from '@/lib/dashboard/format';
import type { Ipo } from '@/lib/dashboard/iposApi';
import type { NotificationPayload } from '@/lib/notifications/types';
import { fmtDay } from '@/lib/dashboard/ipoView';
import { IPO_TRIGGER_LABELS, type IpoWatchHit } from './ipoAlerts';
import type {
  Alert,
  CumulativeDrawdownParams,
  EvalResult,
  IpoAlertParams,
  NavThresholdParams,
  PercentMoveParams,
  PortfolioPnlParams,
  PriceThresholdParams,
  TrailingStopParams,
  ValuationPeParams,
  Week52BreachParams,
} from './types';

export function buildIpoWatchPayload(hit: IpoWatchHit): NotificationPayload {
  const { ipo, kind } = hit;
  const gmpNote =
    ipo.gmp_pct !== null ? ` GMP ${ipo.gmp_pct >= 0 ? '+' : ''}${ipo.gmp_pct}% (unofficial)` : '';
  const line: Record<IpoWatchHit['kind'], string> = {
    opens: hit.late ? `${ipo.name} IPO ${openUntil(ipo)}.` : `${ipo.name} IPO opens for subscription today.`,
    last_day: `${ipo.name} IPO closes today — last day to apply.`,
    allotment: hit.late ? `${ipo.name} IPO allotment was on ${fmtDay(ipo.allotment_date)}.` : `${ipo.name} IPO allotment is today.`,
    listing: hit.late ? `${ipo.name} IPO listed on ${fmtDay(ipo.listing_date)}.` : `${ipo.name} IPO lists today.`,
    gmp: `${ipo.name} IPO grey-market premium is at or above your threshold.`,
  };
  return {
    kind: 'ipo',
    title: line[kind].replace(/\.$/, ''),
    body: `${line[kind]}${gmpNote}`,
    href: '/ipos',
    meta: { ipoSlug: ipo.slug, watchKind: kind },
  };
}

const openUntil = (ipo: Ipo): string => `is open for subscription until ${fmtDay(ipo.close_date)}`;

/** What happened, in words that stay true when the alert is delivered after the day itself. */
function ipoEventText(trigger: IpoAlertParams['trigger'], ipo: Ipo | undefined, today: string | undefined): string {
  const label = IPO_TRIGGER_LABELS[trigger];
  if (!ipo || !today) return label;
  if (trigger === 'opens' && ipo.open_date !== today) return openUntil(ipo);
  if (trigger === 'allotment_listing' && ipo.allotment_date !== today && ipo.listing_date !== today) {
    return ipo.listing_date && ipo.listing_date < today ? `listed on ${fmtDay(ipo.listing_date)}` : `allotment was on ${fmtDay(ipo.allotment_date)}`;
  }
  return label;
}

export function buildIpoAlertPayload(params: IpoAlertParams, ipo: Ipo | undefined, today?: string): NotificationPayload {
  const name = ipo?.name ?? params.ipoSlug;
  const what = ipoEventText(params.trigger, ipo, today);
  const gmpNote =
    params.trigger === 'gmp_threshold' && ipo?.gmp_pct != null
      ? ` — now ${ipo.gmp_pct >= 0 ? '+' : ''}${ipo.gmp_pct}% (unofficial grey-market estimate)`
      : '';
  return {
    kind: 'ipo',
    title: `${name} — ${what}`,
    body: `Your IPO alert for ${name}: ${what}${gmpNote}.`,
    href: '/ipos',
    meta: { ipoSlug: params.ipoSlug, trigger: params.trigger },
  };
}

export function buildNavPayload(alert: Alert, p: NavThresholdParams, nav: number, navDate: string | null): NotificationPayload {
  const shown = `₹${nav.toLocaleString('en-IN', { maximumFractionDigits: 4 })}`;
  return {
    kind: 'alert',
    title: `${p.fundName}: NAV ${shown}`,
    body: `The NAV of ${p.fundName}${navDate ? ` dated ${navDate}` : ''} is ${shown}, ${p.direction === 'above' ? 'at or above' : 'at or below'} the ₹${p.threshold.toLocaleString('en-IN')} you set.`,
    href: `/funds/${p.schemeCode}`,
    meta: { alertId: alert.id, alertType: alert.type, observedValue: nav, source: alert.source },
  };
}

export function buildAlertPayload(alert: Alert, result: EvalResult): NotificationPayload {
  const meta = { alertId: alert.id, alertType: alert.type, observedValue: result.observedValue, source: alert.source };
  const href = alert.symbol ? `/stock/${alert.symbol}` : '/portfolio';
  const sym = alert.symbol ?? '';

  switch (alert.type) {
    case 'price_threshold': {
      const p = alert.params as PriceThresholdParams;
      const verb = p.direction === 'above' ? 'rose to' : 'fell to';
      return {
        kind: 'alert',
        title: `${sym} ${verb} ${formatInr(result.observedValue)}`,
        body: `Your ${p.direction === 'above' ? 'target' : 'stop-loss'} of ${formatInr(p.threshold)} on ${sym} was reached — last price ${formatInr(result.observedValue)}.`,
        href,
        meta: { ...meta, direction: p.direction },
      };
    }
    case 'percent_move': {
      const p = alert.params as PercentMoveParams;
      const move = result.observedValue;
      return {
        kind: 'alert',
        title: `${sym} moved ${move >= 0 ? '+' : ''}${move.toFixed(2)}% today`,
        body: `${sym} is ${move >= 0 ? 'up' : 'down'} ${Math.abs(move).toFixed(2)}% from its previous close, past your ${p.pct}% ${p.direction} threshold.`,
        href,
        meta: { ...meta, direction: move < 0 ? 'down' : 'up' },
      };
    }
    case 'week52_breach': {
      const p = alert.params as Week52BreachParams;
      const near = p.withinPct && p.withinPct > 0 ? ` (within ${p.withinPct}%)` : '';
      return {
        kind: 'alert',
        title: `${sym} near its 52-week ${p.edge}${near}`,
        body: `${sym} at ${formatInr(result.observedValue)} has reached its 52-week ${p.edge}${near}.`,
        href,
        meta: { ...meta, direction: p.edge === 'low' ? 'below' : 'above' },
      };
    }
    case 'trailing_stop': {
      const p = alert.params as TrailingStopParams;
      const peak = alert.peakPrice ?? result.observedValue;
      return {
        kind: 'alert',
        title: `${sym} hit its trailing stop`,
        body: `${sym} fell to ${formatInr(result.observedValue)}, ${p.trailPct}% below its peak of ${formatInr(peak)} since this alert armed.`,
        href,
        meta,
      };
    }
    case 'cumulative_drawdown': {
      const p = alert.params as CumulativeDrawdownParams;
      const move = result.observedValue;
      return {
        kind: 'alert',
        title: `${sym} down ${Math.abs(move).toFixed(1)}% over ${p.windowSessions} sessions`,
        body: `${sym} has fallen ${Math.abs(move).toFixed(2)}% over the last ${p.windowSessions} trading sessions — past your ${p.pct}% drawdown threshold. A single day's move can look tame while a slide like this adds up.`,
        href,
        meta,
      };
    }
    case 'valuation_pe': {
      const p = alert.params as ValuationPeParams;
      const pe = result.observedValue.toFixed(1);
      return {
        kind: 'alert',
        title: `${sym} P/E is ${pe}`,
        body: `${sym} trades at a P/E of ${pe}, at or below ${p.maxPe} as you asked to be told. The P/E is on the last reported earnings.`,
        href,
        meta,
      };
    }
    case 'portfolio_pnl': {
      const p = alert.params as PortfolioPnlParams;
      const scope = alert.symbol ? `${alert.symbol} position` : 'Your portfolio';
      const label =
        p.metric === 'total_value'
          ? 'value'
          : p.metric === 'unrealized_pnl'
            ? 'unrealised P&L'
            : 'unrealised P&L %';
      const shown =
        p.metric === 'unrealized_pnl_pct'
          ? `${result.observedValue.toFixed(2)}%`
          : formatInr(result.observedValue);
      return {
        kind: 'alert',
        title: `${scope} ${label} crossed ${p.direction} ${p.metric === 'unrealized_pnl_pct' ? `${p.threshold}%` : formatInr(p.threshold)}`,
        body: `${scope} ${label} is now ${shown}.`,
        href,
        meta,
      };
    }
    default:
      // ipo / ipo_watch build their own payloads (buildIpo*Payload)
      return { kind: 'alert', title: 'Alert triggered', body: '', href, meta };
  }
}
