'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { UptimeCard } from '@/components/status/UptimeCard';
import type { ComponentHealth, CronStatus, SystemStatus } from '@/lib/system/health';
import { formatVersion } from '@/lib/version';
import styles from './page.module.css';

interface Props {
  readonly initialStatus: SystemStatus;
}

const STATUS_LABEL: Record<ComponentHealth['status'], string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  down: 'Outage',
  not_configured: 'Not configured',
};

const OVERALL_LABEL: Record<ComponentHealth['status'], string> = {
  operational: 'All systems operational',
  degraded: 'Degraded performance',
  down: 'Outage detected',
  not_configured: 'All systems operational',
};

const CRON_LEVEL_LABEL: Record<'info' | 'warn' | 'error', string> = {
  info: 'Succeeded',
  warn: 'Warning',
  error: 'Failed',
};

function StatusDot({ status }: { status: ComponentHealth['status'] }) {
  return <span className={`${styles.dot} ${styles[`dot_${status}`]}`} aria-hidden="true" />;
}

function RefreshIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={spinning ? styles.spin : undefined}
    >
      <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  );
}

function formatTs(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '—';
  const formatted = d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  });
  return `${formatted} UTC`;
}

export function StatusPageClient({ initialStatus }: Props) {
  const [status, setStatus] = useState(initialStatus);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [historyTab, setHistoryTab] = useState<'components' | 'crons'>('components');
  const [resolution, setResolution] = useState<'30d' | '24h'>('30d');

  const refresh = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const res = await fetch('/api/status', { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json.success) {
        setStatus(json.data);
      } else {
        setRefreshError('Could not refresh status checks. Showing the last known result.');
      }
    } catch {
      setRefreshError('Could not reach the status endpoint. Showing the last known result.');
    } finally {
      setRefreshing(false);
    }
  };

  const summaryStats = useMemo(() => {
    const active = status.components.filter((c) => c.status !== 'not_configured');
    const healthy = active.filter((c) => c.status === 'operational').length;
    const latencies = status.components
      .map((c) => c.latencyMs)
      .filter((ms): ms is number => typeof ms === 'number');
    const avgLatency =
      latencies.length > 0
        ? Math.round(latencies.reduce((sum, n) => sum + n, 0) / latencies.length)
        : null;
    const cronsOk = status.crons.filter((c) => c.lastRun?.level === 'info').length;
    return {
      healthy,
      activeCount: active.length,
      avgLatency,
      cronsOk,
      cronCount: status.crons.length,
    };
  }, [status]);

  const recent24h = resolution === '24h' ? status.history.recent24h : undefined;
  const historyServices = recent24h
    ? historyTab === 'components'
      ? recent24h.components
      : recent24h.crons
    : historyTab === 'components'
      ? status.history.components
      : status.history.crons;

  const historyTitle = recent24h
    ? historyTab === 'components'
      ? 'Infrastructure (last 24 hours)'
      : 'Scheduled jobs (last 24 hours)'
    : historyTab === 'components'
      ? 'Infrastructure uptime (30 days)'
      : 'Scheduled job history (30 days)';
  const historyReadable = historyTab === 'components' ? status.availability.history : status.availability.jobs;

  const historyControls = (
    <div className={styles.switchStack}>
      <div className={styles.tabGroup} role="group" aria-label="History view">
        <button
          type="button"
          aria-pressed={historyTab === 'components'}
          className={`${styles.tabBtn} ${
            historyTab === 'components' ? styles.tabBtnActive : ''
          }`}
          onClick={() => setHistoryTab('components')}
        >
          Infrastructure
        </button>
        <button
          type="button"
          aria-pressed={historyTab === 'crons'}
          className={`${styles.tabBtn} ${
            historyTab === 'crons' ? styles.tabBtnActive : ''
          }`}
          onClick={() => setHistoryTab('crons')}
        >
          Scheduled jobs
        </button>
      </div>
      {status.history.recent24h && (
        <div className={styles.tabGroup} role="group" aria-label="Timeframe resolution">
          <button
            type="button"
            aria-pressed={resolution === '30d'}
            className={`${styles.tabBtn} ${
              resolution === '30d' ? styles.tabBtnActive : ''
            }`}
            onClick={() => setResolution('30d')}
          >
            30d daily
          </button>
          <button
            type="button"
            aria-pressed={resolution === '24h'}
            className={`${styles.tabBtn} ${
              resolution === '24h' ? styles.tabBtnActive : ''
            }`}
            onClick={() => setResolution('24h')}
          >
            24h (30m)
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <header className={styles.heroBand}>
        <div className={styles.hero}>
          <div className={styles.heroText}>
            <div className={styles.badge}>
              <StatusDot status={status.overall} />
              System status
            </div>
            <h1 className={styles.title}>{OVERALL_LABEL[status.overall]}</h1>
            <p className={styles.subtitle}>
              Infrastructure health checked on demand, with 30-day history from scheduled probes.
            </p>
            {status.overall !== 'operational' && (
              <p className={styles.affectedNote} role="status">
                Affected:{' '}
                {status.components
                  .filter((c) => c.status === 'down' || c.status === 'degraded')
                  .map((c) => c.label)
                  .join(', ') || 'See components below'}
              </p>
            )}
            <div className={styles.metaBar}>
              <span className={styles.checkedAt}>
                Checked <time dateTime={status.checkedAt}>{formatTs(status.checkedAt)}</time>
              </span>
              <span className={styles.metaSep} aria-hidden="true">
                ·
              </span>
              <Link href="/changelog" className={styles.versionLink}>
                Version {formatVersion(status.version)}
              </Link>
            </div>
            <div className={styles.heroActions}>
              <button
                type="button"
                className={styles.refreshBtn}
                onClick={refresh}
                disabled={refreshing}
              >
                <RefreshIcon spinning={refreshing} />
                <span>{refreshing ? 'Checking…' : 'Refresh checks'}</span>
              </button>
              <a href="/api/status" className={styles.apiBtn}>
                JSON endpoint
              </a>
            </div>
            {refreshError && (
              <p className={styles.refreshError} role="alert">
                {refreshError}
              </p>
            )}
          </div>

          <div className={styles.summaryPanel}>
            <div className={styles.summaryEyebrow}>Summary</div>
            <div className={styles.summaryGrid}>
              <div className={styles.summaryCell}>
                <div className={styles.summaryLabel}>Components up</div>
                <div className={`${styles.summaryValue} ${styles.summaryMint}`}>
                  {summaryStats.healthy}/{summaryStats.activeCount}
                </div>
                <div className={styles.summaryHint}>Configured services</div>
              </div>
              <div className={styles.summaryCell}>
                <div className={styles.summaryLabel}>Avg latency</div>
                <div className={styles.summaryValue}>
                  {summaryStats.avgLatency !== null ? `${summaryStats.avgLatency} ms` : '—'}
                </div>
                <div className={styles.summaryHint}>Live probe mean</div>
              </div>
              <div className={styles.summaryCell}>
                <div className={styles.summaryLabel}>Scheduled jobs</div>
                <div className={styles.summaryValue}>
                  {status.availability.jobs ? `${summaryStats.cronsOk}/${summaryStats.cronCount}` : '—'}
                </div>
                <div className={styles.summaryHint}>Healthy latest run</div>
              </div>
              <div className={styles.summaryCell}>
                <div className={styles.summaryLabel}>History window</div>
                <div className={styles.summaryValue}>{status.history.days}d</div>
                <div className={styles.summaryHint}>30-min probe · 30d TTL</div>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className={styles.content}>
        {historyReadable ? (
          <>
            <UptimeCard
              key={`${historyTab}-${resolution}`}
              title={historyTitle}
              services={historyServices}
              mode={recent24h ? 'slots' : 'days'}
              days={recent24h ? recent24h.slots : status.history.days}
              endDate={status.history.endDate}
              endSlotMs={recent24h?.endSlotMs}
              intervalLabel={
                recent24h
                  ? '1 bar = 30 min · 48 real probes/24h'
                  : '1 bar = 1 UTC day · up to 48 checks/day'
              }
              emptyNoun={historyTab === 'components' ? 'checks' : 'job runs'}
              itemNoun={historyTab === 'components' ? ['service', 'services'] : ['job', 'jobs']}
              headerAction={historyControls}
            />
            {historyTab === 'components' && resolution === '30d' && status.history.endDate <= '2027-01-26' && (
              <p className={styles.unavailableNote} role="note">
                Fundamentals API outages recorded between 9 and 26 December 2026 were caused by a 5-second health probe
                timeout during cold starts (fixed on 26 December; probes now retry once after a timeout). Those entries
                will age out of the 30-day window automatically.
              </p>
            )}
          </>
        ) : (
          <section className={styles.sectionBlock} aria-labelledby="history-heading">
            <div className={styles.sectionHead}>
              <h2 id="history-heading" className={styles.sectionTitle}>
                {historyTitle}
              </h2>
              {historyControls}
            </div>
            <p className={styles.unavailableNote} role="status">
              The stored history could not be read just now, so no uptime figure is shown. This does not mean nothing
              happened.
            </p>
          </section>
        )}

        <section className={styles.sectionBlock} aria-labelledby="components-heading">
          <div className={styles.sectionHead}>
            <h2 id="components-heading" className={styles.sectionTitle}>
              Live component checks
            </h2>
            <span className={styles.sectionMeta}>Probed on demand</span>
          </div>
          <div className={styles.componentGrid}>
            {status.components.map((c) => (
              <div key={c.id} className={styles.componentCard}>
                <div className={styles.componentCardTop}>
                  <div className={styles.componentRowLeft}>
                    <StatusDot status={c.status} />
                    <span className={styles.componentLabel}>{c.label}</span>
                  </div>
                  <span className={`${styles.badgePill} ${styles[`badge_${c.status}`]}`}>
                    {STATUS_LABEL[c.status]}
                  </span>
                </div>
                <div className={styles.componentCardBottom}>
                  <span className={styles.componentDetail}>
                    {c.detail ?? (c.status === 'operational' ? 'Responding normally' : '')}
                  </span>
                  {typeof c.latencyMs === 'number' && (
                    <span className={styles.latencyChip}>{c.latencyMs} ms</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className={styles.sectionBlock} aria-labelledby="crons-heading">
          <div className={styles.sectionHead}>
            <h2 id="crons-heading" className={styles.sectionTitle}>
              Scheduled jobs
            </h2>
            <span className={styles.sectionMeta}>Latest recorded runs</span>
          </div>
          <div className={styles.componentList}>
            {status.crons.map((c: CronStatus) => (
              <div key={c.id} className={styles.componentRow}>
                <div className={styles.componentRowLeft}>
                  <span className={styles.componentLabel}>{c.label}</span>
                </div>
                <div className={styles.componentRowRight}>
                  <span className={styles.componentDetail}>
                    {c.lastRun ? (
                      <>
                        Last ran <time dateTime={new Date(c.lastRun.ts).toISOString()}>{formatTs(c.lastRun.ts)}</time>
                      </>
                    ) : status.availability.jobs ? (
                      'No runs recorded yet'
                    ) : (
                      'Last run unavailable'
                    )}
                  </span>
                  {typeof c.lastRun?.durationMs === 'number' && (
                    <span className={styles.latencyChip}>{c.lastRun.durationMs} ms</span>
                  )}
                  {c.lastRun && (
                    <span className={`${styles.badgePill} ${styles[`level_${c.lastRun.level}`]}`}>
                      {CRON_LEVEL_LABEL[c.lastRun.level] ?? c.lastRun.level}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <p className={styles.footnote}>
          Live checks run directly against MarketMitra&rsquo;s dependencies on each load, paired
          with an automated probe scheduled every 30 minutes (48 real checks/day when online). Days
          without recorded probes or job runs appear in grey (&ldquo;No data&rdquo;) rather than
          assuming 100% uptime; all stored history expires after 30 days.
        </p>
      </main>
    </>
  );
}
