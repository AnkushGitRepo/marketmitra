// What a fired alert shows in the designed email (ADR 0040). Pure: the quote, holding and clock are
// passed in. Alerts the design does not cover return null and keep the plain email.

import { formatInr } from '@/lib/dashboard/format';
import { TARGET_ALERT_NOTE_PREFIX } from '@/lib/conviction/targetAlert';
import type { AlertEmailType, Direction } from '@/emails/tones';
import type {
  Alert,
  CumulativeDrawdownParams,
  PercentMoveParams,
  PriceThresholdParams,
  TrailingStopParams,
  Week52BreachParams,
} from './types';

export interface AlertEmailData {
  type: AlertEmailType;
  direction: Direction;
  stockName: string;
  ticker: string;
  exchange: 'NSE' | 'BSE';
  triggeredAt: string;
  currentPrice: string;
  priceLabel: string;
  changePct: string;
  changePeriod: string;
  triggerLabel: string;
  triggerLevel: string;
  /** Empty when the stock is not held. */
  holdingImpact: string;
  holdingDetail: string;
}

export interface AlertEmailSource {
  alert: Pick<Alert, 'type' | 'symbol' | 'params' | 'note' | 'peakPrice'>;
  quote:
    | { price: string | null; prev_close: string | null; change_pct: string | null; week52_high: string | null; week52_low: string | null }
    | undefined;
  companyName: string | null;
  holding: { quantity: number } | null;
  observedValue: number;
  now: Date;
}

interface Trigger {
  type: AlertEmailType;
  label: string;
  level: string;
}

const numberOrNull = (raw: string | null | undefined): number | null => {
  const value = raw === null || raw === undefined ? NaN : Number(raw);
  return Number.isFinite(value) ? value : null;
};

function triggerFor({ alert, quote, observedValue }: AlertEmailSource): Trigger | null {
  switch (alert.type) {
    case 'price_threshold': {
      const p = alert.params as PriceThresholdParams;
      const isTarget = p.direction === 'above' || Boolean(alert.note?.startsWith(TARGET_ALERT_NOTE_PREFIX));
      return isTarget
        ? { type: 'PRICE TARGET', label: 'Price target', level: formatInr(p.threshold) }
        : { type: 'STOP-LOSS', label: 'Stop-loss level', level: formatInr(p.threshold) };
    }
    case 'trailing_stop': {
      const { trailPct } = alert.params as TrailingStopParams;
      const peak = alert.peakPrice ?? observedValue;
      return { type: 'STOP-LOSS', label: 'Trailing stop', level: formatInr(Math.round(peak * (100 - trailPct)) / 100) };
    }
    case 'cumulative_drawdown':
      return { type: 'DRAWDOWN', label: 'Drawdown limit', level: `${(alert.params as CumulativeDrawdownParams).pct}%` };
    case 'percent_move':
      return { type: 'BIG MOVE', label: 'Move threshold', level: `${(alert.params as PercentMoveParams).pct}%` };
    case 'week52_breach': {
      const { edge } = alert.params as Week52BreachParams;
      const level = numberOrNull(edge === 'high' ? quote?.week52_high : quote?.week52_low);
      return level === null ? null : { type: '52-WEEK', label: `52-week ${edge}`, level: formatInr(level) };
    }
    default:
      return null;
  }
}

export function alertEmailData(source: AlertEmailSource): AlertEmailData | null {
  const { alert, quote, companyName, holding, observedValue, now } = source;
  const price = numberOrNull(quote?.price);
  const todayPct = numberOrNull(quote?.change_pct);
  const trigger = triggerFor(source);
  if (!alert.symbol || price === null || !trigger) return null;

  // A drawdown is judged over its window (the observed value is that move); everything else over today.
  const isWindow = alert.type === 'cumulative_drawdown';
  const movePct = isWindow ? observedValue : todayPct;
  if (movePct === null) return null;
  const changePeriod = isWindow ? `over ${(alert.params as CumulativeDrawdownParams).windowSessions} sessions` : 'today';
  const direction: Direction = movePct < 0 ? 'down' : 'up';

  const time = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })
    .format(now)
    .replace(/\s/g, ' ');
  // Rupee change over the same period, worked back from the percentage.
  const impact = holding && movePct > -100 ? Math.abs(price - price / (1 + movePct / 100)) * holding.quantity : null;

  return {
    type: trigger.type,
    direction,
    stockName: companyName?.trim() || alert.symbol,
    ticker: alert.symbol,
    exchange: 'NSE',
    triggeredAt: `${time} IST`,
    currentPrice: formatInr(price),
    priceLabel: `at ${time}`,
    changePct: `${Math.abs(movePct).toFixed(2)}%`,
    changePeriod,
    triggerLabel: trigger.label,
    triggerLevel: trigger.level,
    holdingImpact: impact === null ? '' : formatInr(Math.round(impact)),
    holdingDetail:
      impact === null || !holding
        ? ''
        : `${direction === 'down' ? 'lower' : 'higher'} ${changePeriod}, on ${holding.quantity} ${holding.quantity === 1 ? 'share' : 'shares'}`,
  };
}
