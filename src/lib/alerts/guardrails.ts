// Default guardrail alerts, created automatically on every new holding
// (ADR 0030 — the direct fix for a holding sitting completely unwatched,
// which is what let a real portfolio's ~40%-over-4-sessions slide in one
// stock go unnoticed). Not silent: every creation is logged to the Mitra
// activity trail (src/lib/mitra/activityLog.ts) and announced through the
// user's configured notification channels, with the reason stated plainly.

import { hasPriceHistory } from './priceHistory';
import { createAlert, listAlerts, type CreateAlertInput } from './store';
import { isPriceableSymbol } from './symbolCheck';
import { getAutoGuardrailsEnabled } from '@/lib/userSettings';
import { getPreferences } from '@/lib/preferences/store';
import { guardrailDefaultsFor, type GuardrailDefaults } from '@/lib/onboarding/profiles';
import { logMitraAction } from '@/lib/mitra/activityLog';
import { deliverNotification, resolveChannels } from '@/lib/notifications/deliver';
import type { NotificationPayload } from '@/lib/notifications/types';
import type { Alert } from './types';

export const DEFAULT_TRAIL_PCT = 10;
export const DEFAULT_DRAWDOWN_WINDOW_SESSIONS = 4;
export const DEFAULT_DRAWDOWN_PCT = 15;

const GUARDRAIL_NOTE =
  'Auto-created by Mitra as a default guardrail — edit or remove anytime.';

/** The percentages for this user's default pair: the first-run risk profile's (ADR 0075), else the original ones. */
export async function guardrailDefaultsForUser(userId: string): Promise<GuardrailDefaults> {
  const profile = (await getPreferences(userId)).onboarding.riskProfile;
  return profile ? guardrailDefaultsFor(profile) : { trailPct: DEFAULT_TRAIL_PCT, drawdownPct: DEFAULT_DRAWDOWN_PCT };
}

/** The default trailing-stop and drawdown pair for one symbol. */
export function defaultAlertInputs(
  symbol: string,
  { trailPct, drawdownPct }: GuardrailDefaults
): Pick<CreateAlertInput, 'type' | 'symbol' | 'params' | 'rearm' | 'cooldownMinutes'>[] {
  const shared = { symbol, rearm: true, cooldownMinutes: 240 };
  return [
    { ...shared, type: 'trailing_stop', params: { trailPct } },
    { ...shared, type: 'cumulative_drawdown', params: { windowSessions: DEFAULT_DRAWDOWN_WINDOW_SESSIONS, pct: drawdownPct } },
  ];
}

/**
 * Creates the default trailing-stop + cumulative-drawdown pair for a
 * newly added holding (the trailing stop alone where there is no daily
 * price history, #1076), unless the user has turned auto-guardrails off in
 * settings. A type the user already has an alert of for this symbol, in any
 * status, is not added again (#1093); existing alerts are only read. Call this after a holding write succeeds — it never throws
 * (a guardrail-creation hiccup must not fail the holding add itself) and
 * returns whatever it managed to create, which may be an empty array.
 */
export async function createGuardrailAlertsForHolding(
  userId: string,
  symbol: string
): Promise<Alert[]> {
  try {
    const enabled = await getAutoGuardrailsEnabled(userId);
    if (!enabled) return [];

    const sym = symbol.trim().toUpperCase();
    // A guardrail on a symbol nothing can price never fires, and announcing it would claim cover that is not there (#1016).
    if (!sym || !(await isPriceableSymbol(sym))) return [];

    const [defaults, hasHistory, existing] = await Promise.all([
      guardrailDefaultsForUser(userId),
      hasPriceHistory(sym),
      listAlerts(userId),
    ]);
    const { trailPct, drawdownPct } = defaults;
    const extra = { note: GUARDRAIL_NOTE, source: 'auto_guardrail' as const };

    // A drawdown watch compares with earlier daily closes; without them it would look like cover and never fire.
    const taken = new Set(existing.filter((a) => a.symbol?.toUpperCase() === sym).map((a) => a.type));
    const inputs = defaultAlertInputs(sym, defaults).filter(
      (i) => (hasHistory || i.type !== 'cumulative_drawdown') && !taken.has(i.type)
    );
    if (inputs.length === 0) return [];
    const created: Alert[] = [];
    for (const input of inputs) created.push(await createAlert(userId, { ...input, ...extra }));

    await Promise.all(
      created.map((alert) =>
        logMitraAction({
          userId,
          action: 'alert_created',
          alertId: alert.id,
          symbol: sym,
          before: null,
          after: { type: alert.type, params: alert.params },
          reason:
            alert.type === 'trailing_stop'
              ? `Added ${sym} to your portfolio with no trailing stop on it, so I set a default ${trailPct}% trailing stop — it locks in as the price rises instead of sitting at one fixed floor.`
              : `Added ${sym} with no drawdown watch on it, so I set a ${drawdownPct}% drawdown watch over ${DEFAULT_DRAWDOWN_WINDOW_SESSIONS} sessions — this catches a slow multi-day slide even when no single day looks alarming on its own.`,
          source: 'auto_guardrail',
        })
      )
    );

    const added = created.map((a) =>
      a.type === 'trailing_stop'
        ? `a ${trailPct}% trailing stop`
        : `a ${drawdownPct}% / ${DEFAULT_DRAWDOWN_WINDOW_SESSIONS}-session drawdown watch`
    );
    const noHistoryNote = hasHistory
      ? ''
      : ` There is no daily price history for ${sym}, so I did not add a drawdown watch: it could never notify you.`;
    const noun = created.length === 1 ? 'alert' : 'alerts';

    const payload: NotificationPayload = {
      kind: 'system',
      title: `Guardrail ${noun} set up for ${sym}`,
      body: `For ${sym}, I added ${added.join(' and ')}.${noHistoryNote} See, edit, or remove ${created.length === 1 ? 'the alert' : 'these'} anytime on the Alerts page — or turn auto-guardrails off in Settings.`,
      href: '/alerts',
      meta: { symbol: sym, source: 'auto_guardrail' },
    };
    const channels = await resolveChannels(userId);
    await deliverNotification(userId, payload, channels);

    return created;
  } catch {
    // A guardrail-creation failure must never block adding the holding
    // itself — the caller already committed that write.
    return [];
  }
}
