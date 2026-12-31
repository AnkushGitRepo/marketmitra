'use client';

import { useState } from 'react';
import { CacheControl } from './CacheControl';
import type { ComponentHealth, CronStatus, SystemStatus } from '@/lib/system/health';
import type { EventLevel, SystemEvent } from '@/lib/system/eventLog';
import styles from './page.module.css';

interface Props {
  initialStatus: SystemStatus;
  initialEvents: SystemEvent[];
  /** The first read of the event log failed, so an empty table means unknown. */
  initialLogsUnavailable: boolean;
  /** Operator-only; false hides the event log (the API refuses it too). */
  canViewLogs: boolean;
}

const STATUS_LABEL: Record<ComponentHealth['status'], string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  down: 'Down',
  not_configured: 'Not configured',
};

function StatusPill({ status }: { status: ComponentHealth['status'] }) {
  return (
    <span className={`${styles.pill} ${styles[`pill_${status}`]}`}>{STATUS_LABEL[status]}</span>
  );
}

function formatTs(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

const LEVELS: Array<EventLevel | 'all'> = ['all', 'info', 'warn', 'error'];

const LOG_ERROR = 'Could not read the event log. Try again.';

export function SystemPageClient({ initialStatus, initialEvents, initialLogsUnavailable, canViewLogs }: Props) {
  const [status, setStatus] = useState(initialStatus);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [logError, setLogError] = useState<string | null>(initialLogsUnavailable ? LOG_ERROR : null);

  const [events, setEvents] = useState(initialEvents);
  const [level, setLevel] = useState<EventLevel | 'all'>('all');
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [hasMore, setHasMore] = useState(initialEvents.length === 50);

  const refreshStatus = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const res = await fetch('/api/status', { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json.success) setStatus(json.data);
      else setRefreshError('Could not refresh. Showing the last known result.');
    } catch {
      setRefreshError('Could not reach the server. Showing the last known result.');
    } finally {
      setRefreshing(false);
    }
  };

  const loadLogs = async (opts: { level?: EventLevel | 'all'; before?: string } = {}) => {
    setLoadingLogs(true);
    setLogError(null);
    try {
      const params = new URLSearchParams();
      const useLevel = opts.level ?? level;
      if (useLevel !== 'all') params.set('level', useLevel);
      if (opts.before) params.set('before', opts.before);
      params.set('limit', '50');
      const res = await fetch(`/api/system/logs?${params.toString()}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error('log request failed');
      const batch: SystemEvent[] = json.data;
      setEvents((prev) => (opts.before ? [...prev, ...batch] : batch));
      setHasMore(batch.length === 50);
    } catch {
      setLogError(LOG_ERROR);
      if (!opts.before) {
        setEvents([]);
        setHasMore(false);
      }
    } finally {
      setLoadingLogs(false);
    }
  };

  const changeLevel = (next: EventLevel | 'all') => {
    setLevel(next);
    void loadLogs({ level: next });
  };

  const loadMore = () => {
    const last = events[events.length - 1];
    if (last) void loadLogs({ before: new Date(last.ts).toISOString() });
  };

  return (
    <div className={styles.pageRoot}>
      <div className={styles.headRow}>
        <div>
          <p className={styles.eyebrow}>Infrastructure</p>
          <h1 className={styles.h1}>System status</h1>
          <p className={styles.introNote}>
            Live health of every component this deployment depends on, plus the last 30 days of cron
            / job activity. The same checks power the public <a href="/status">/status</a> page.
          </p>
        </div>
        <button
          type="button"
          className={styles.refreshBtn}
          onClick={refreshStatus}
          disabled={refreshing}
        >
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      <p className={styles.checkedAt}>
        Overall: <StatusPill status={status.overall} /> &middot; checked{' '}
        {formatTs(status.checkedAt)}
      </p>
      {refreshError && (
        <p className={styles.errorNote} role="alert">
          {refreshError}
        </p>
      )}

      <div className={styles.componentGrid}>
        {status.components.map((c) => (
          <div key={c.id} className={styles.componentCard}>
            <div className={styles.componentCardHead}>
              <span className={styles.componentLabel}>{c.label}</span>
              <StatusPill status={c.status} />
            </div>
            {c.detail && <p className={styles.componentDetail}>{c.detail}</p>}
            {typeof c.latencyMs === 'number' && (
              <p className={styles.componentLatency}>{c.latencyMs} ms</p>
            )}
          </div>
        ))}
      </div>

      <CacheControl />

      <h2 className={styles.sectionTitle}>Scheduled jobs</h2>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Job</th>
              <th>Last run</th>
              <th>Result</th>
              <th>Duration</th>
            </tr>
          </thead>
          <tbody>
            {status.crons.map((c: CronStatus) => (
              <tr key={c.id}>
                <td>{c.label}</td>
                <td>{c.lastRun ? formatTs(c.lastRun.ts) : status.availability.jobs ? 'No runs recorded yet' : 'Unavailable'}</td>
                <td>
                  {c.lastRun ? (
                    <span className={`${styles.levelTag} ${styles[`level_${c.lastRun.level}`]}`}>
                      {c.lastRun.level}
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td>{c.lastRun?.durationMs != null ? `${c.lastRun.durationMs} ms` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!canViewLogs ? (
        <p className={styles.introNote}>
          The event log is restricted to the operator of this instance.
        </p>
      ) : (
        <>
          <div className={styles.headRow}>
            <h2 className={styles.sectionTitle}>Event log</h2>
            <div className={styles.levelFilter}>
              {LEVELS.map((l) => (
                <button
                  key={l}
                  type="button"
                  className={`${styles.filterBtn} ${level === l ? styles.filterBtnActive : ''}`}
                  onClick={() => changeLevel(l)}
                >
                  {l === 'all' ? 'All' : l}
                </button>
              ))}
            </div>
          </div>

          {logError && (
            <p className={styles.errorNote} role="alert">
              {logError}
            </p>
          )}

          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Level</th>
                  <th>Source</th>
                  <th>Message</th>
                  <th>Duration</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td>{formatTs(e.ts)}</td>
                    <td>
                      <span className={`${styles.levelTag} ${styles[`level_${e.level}`]}`}>
                        {e.level}
                      </span>
                    </td>
                    <td className={styles.mono}>{e.source}</td>
                    <td>
                      {e.message}
                      {typeof e.meta?.count === 'number' && e.meta.count > 1 && ` (${e.meta.count} times this hour)`}
                    </td>
                    <td>{e.durationMs != null ? `${e.durationMs} ms` : '—'}</td>
                  </tr>
                ))}
                {events.length === 0 && (
                  <tr>
                    <td colSpan={5} className={styles.emptyRow}>
                      {loadingLogs ? 'Loading…' : logError ? 'Event log unavailable.' : 'No events recorded yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {hasMore && (
            <button
              type="button"
              className={styles.loadMoreBtn}
              onClick={loadMore}
              disabled={loadingLogs}
            >
              {loadingLogs ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
    </div>
  );
}
