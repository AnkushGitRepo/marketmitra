import { getCurrentUserId } from '@/lib/currentUserId';
import { DEFAULT_DRAWDOWN_WINDOW_SESSIONS, guardrailDefaultsForUser } from '@/lib/alerts/guardrails';
import { listAlerts } from '@/lib/alerts/store';
import { isEncKeyConfigured } from '@/lib/crypto';
import { getAutoGuardrailsEnabled, getNotificationChannelSettingsView } from '@/lib/userSettings';
import { getEmailAlertStatus, type EmailAlertStatus } from '@/lib/notifications/emailStatus';
import type { PortfolioRulesParams } from '@/lib/alerts/types';
import { AlertsPageClient } from './AlertsPageClient';
import styles from './page.module.css';

export const dynamic = 'force-dynamic';

export default async function AlertsPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string; symbol?: string; settings?: string }>;
}) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return (
      <div className={styles.pageRoot}>
        <p className={styles.introNote}>Sign in to manage alerts.</p>
      </div>
    );
  }

  const { new: newParam, symbol, settings } = await searchParams;
  // The percentages follow the risk profile; reading it never throws.
  const guardrailDefaults = guardrailDefaultsForUser(userId);
  // Load all four independent reads together; a failure in any single source degrades only that card rather than returning 500.
  const [alertsResult, channelsResult, guardrailsResult, emailStatusResult] = await Promise.allSettled([
    listAlerts(userId),
    getNotificationChannelSettingsView(userId),
    getAutoGuardrailsEnabled(userId),
    getEmailAlertStatus(userId),
  ]);
  let alerts = alertsResult.status === 'fulfilled' ? alertsResult.value : [];
  const channelsView = channelsResult.status === 'fulfilled' ? channelsResult.value : null;
  const autoGuardrailsEnabled = guardrailsResult.status === 'fulfilled' ? guardrailsResult.value : true;
  const emailStatus: EmailAlertStatus | null = emailStatusResult.status === 'fulfilled' ? emailStatusResult.value : null;

  // The portfolio rules are edited in their own card, not listed among the alerts.
  const rules = alerts.find((a) => a.type === 'portfolio_rules') ?? null;
  alerts = alerts.filter((a) => a.type !== 'portfolio_rules');

  return (
    <AlertsPageClient
      alerts={alerts}
      portfolioRules={rules ? (rules.params as PortfolioRulesParams) : null}
      openNew={newParam === '1' || newParam === 'true'}
      openSettings={settings === '1' || settings === 'true'}
      prefillSymbol={symbol?.toUpperCase()}
      channelsView={channelsView}
      encConfigured={isEncKeyConfigured()}
      autoGuardrailsEnabled={autoGuardrailsEnabled}
      guardrailFigures={{ ...(await guardrailDefaults), windowSessions: DEFAULT_DRAWDOWN_WINDOW_SESSIONS }}
      emailStatus={emailStatus}
      nowIso={new Date().toISOString()}
    />
  );
}
