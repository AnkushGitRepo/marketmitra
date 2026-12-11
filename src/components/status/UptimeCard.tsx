'use client';

/**
 * Adapted from @dorianbaffier's KokonutUI UptimeCard (MIT) to MarketMitra's
 * CSS Modules + tokens.css design system (ADR 0003) and real 30-day telemetry.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  barAt,
  clamp,
  DAY_MS,
  EASE,
  formatUtcDay,
  formatUtcSlotWindow,
  HALF_HOUR_MS,
  HALF_HOUR_SLOTS_PER_DAY,
  statusOf,
  swell,
  UPTIME_HISTORY_DAYS,
  uptimeOf,
  type DayStatus,
  type UptimeService,
} from '@/lib/system/uptime';
import styles from './UptimeCard.module.css';

export interface UptimeCardProps {
  readonly title?: string;
  readonly services: readonly UptimeService[];
  readonly days?: number;
  /** `'days'` = 1 bar per UTC day (`endDate`); `'slots'` = 1 bar per 30-min UTC window (`endSlotMs`). */
  readonly mode?: 'days' | 'slots';
  /** Last day shown as YYYY-MM-DD (UTC). */
  readonly endDate: string;
  /** Rightmost 30-minute UTC bucket epoch ms when `mode === 'slots'`. */
  readonly endSlotMs?: number;
  /** Optional header action (e.g. Infrastructure vs Scheduled jobs + resolution switchers). */
  readonly headerAction?: ReactNode;
  readonly emptyNoun?: string;
  /** Singular/plural label for checked items in summary and empty-day copy. */
  readonly itemNoun?: readonly [string, string];
  /** Centered axis label explaining bucket resolution (e.g. "1 bar = 1 UTC day · up to 48 checks"). */
  readonly intervalLabel?: string;
}

const BAR_CLASS: Record<DayStatus, string> = {
  up: 'barUp',
  degraded: 'barDegraded',
  down: 'barDown',
  none: 'barNone',
};

const STATUS_TEXT: Record<DayStatus, string> = {
  up: 'Operational',
  degraded: 'Degraded',
  down: 'Outage',
  none: 'No data',
};

function CheckCircleIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function AlertTriangleIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function CloseIcon() {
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
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

/** Interactive 30-day uptime bar timeline with magnified pointer/touch focus and incident drawer. */
export function UptimeCard({
  title = '30-day history',
  services,
  days = UPTIME_HISTORY_DAYS,
  mode = 'days',
  endDate,
  endSlotMs = 0,
  headerAction,
  emptyNoun = 'checks',
  itemNoun = ['service', 'services'],
  intervalLabel,
}: UptimeCardProps) {
  const safeDays = Number.isFinite(days) ? Math.max(1, Math.floor(days)) : 1;
  const [active, setActive] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const barsRef = useRef<HTMLDivElement>(null);
  const pointerDayRef = useRef<number | null>(null);

  const sim = useRef({
    weights: new Float64Array(safeDays).fill(1),
    target: new Float64Array(safeDays).fill(1),
    focus: null as number | null,
    raf: 0,
    last: 0,
    reduceMotion: false,
  });

  const endMs = useMemo(() => {
    const parsed = Date.parse(`${endDate}T00:00:00Z`);
    return Number.isFinite(parsed) ? parsed : 0;
  }, [endDate]);

  const labelForIndex = useCallback(
    (idx: number) => {
      if (mode === 'slots') {
        return formatUtcSlotWindow(endSlotMs - (safeDays - 1 - idx) * HALF_HOUR_MS);
      }
      return `${formatUtcDay(endMs - (safeDays - 1 - idx) * DAY_MS)} (UTC)`;
    },
    [mode, endSlotMs, endMs, safeDays]
  );

  const uptimes = useMemo(
    () => services.map((s) => uptimeOf(s, safeDays)),
    [services, safeDays]
  );

  const openIssues = useMemo(
    () =>
      services.filter((s) => {
        const st = statusOf(s, safeDays - 1);
        return st === 'degraded' || st === 'down';
      }),
    [services, safeDays]
  );

  const paint = useCallback(() => {
    const rows = barsRef.current?.querySelectorAll<HTMLElement>('[data-row]');
    const { weights } = sim.current;
    for (const row of rows ?? []) {
      const bars = row.children;
      for (let i = 0; i < bars.length; i++) {
        (bars[i] as HTMLElement).style.flexGrow = (weights[i] ?? 1).toFixed(3);
      }
    }
  }, []);

  const focusOn = useCallback(
    (focus: number | null) => {
      const s = sim.current;
      s.focus = focus;
      swell(s.weights.length, focus, s.target);
      if (s.reduceMotion) {
        if (s.raf) {
          cancelAnimationFrame(s.raf);
          s.raf = 0;
          s.last = 0;
        }
        s.weights.set(s.target);
        paint();
        return;
      }
      if (s.raf) return;

      const step = (now: number) => {
        s.raf = 0;
        const dt = s.last ? Math.min((now - s.last) / 1000, 1 / 30) : 1 / 60;
        s.last = now;
        const k = 1 - Math.exp(-EASE * dt);
        let moving = false;

        for (let i = 0; i < s.weights.length; i++) {
          const gap = s.target[i] - s.weights[i];
          if (Math.abs(gap) > 0.002) {
            s.weights[i] += gap * k;
            moving = true;
          } else {
            s.weights[i] = s.target[i];
          }
        }

        paint();
        if (moving) {
          s.raf = requestAnimationFrame(step);
        } else {
          s.last = 0;
        }
      };

      s.raf = requestAnimationFrame(step);
    },
    [paint]
  );

  useEffect(() => {
    const s = sim.current;
    if (s.weights.length !== safeDays) {
      s.weights = new Float64Array(safeDays).fill(1);
      s.target = new Float64Array(safeDays).fill(1);
      if (s.focus !== null) {
        swell(safeDays, clamp(s.focus, 0, safeDays - 1), s.target);
      }
      paint();
    }
  }, [safeDays, paint]);

  useEffect(() => {
    const s = sim.current;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    s.reduceMotion = mq.matches;
    const onChange = (e: MediaQueryListEvent) => {
      s.reduceMotion = e.matches;
    };
    mq.addEventListener('change', onChange);
    return () => {
      mq.removeEventListener('change', onChange);
      cancelAnimationFrame(s.raf);
    };
  }, []);

  // Re-apply current weights whenever service set switches cleanly.
  useEffect(() => {
    paint();
  }, [services, paint]);

  const dayAt = (clientX: number): number => {
    const rect = barsRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const x = clamp((clientX - rect.left) / rect.width, 0, 1);
    const probe = new Float64Array(safeDays);
    let day = Math.round(x * (safeDays - 1));
    for (let pass = 0; pass < 3; pass++) {
      day = barAt(swell(safeDays, day, probe), x);
    }
    return day;
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' && !event.currentTarget.hasPointerCapture(event.pointerId)) {
      return;
    }
    const day = dayAt(event.clientX);
    if (event.pointerType !== 'mouse') {
      pointerDayRef.current = day;
    }
    setActive(day);
    focusOn(day);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.pointerType !== 'mouse') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* ignore when pointerId is synthetic or no longer active */
      }
    }
    const day = dayAt(event.clientX);
    pointerDayRef.current = day;
    setActive(day);
    focusOn(day);
  };

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    let day = active;
    if (day === null) {
      if (pointerDayRef.current !== null && event.detail > 0) {
        day = pointerDayRef.current;
      } else if (event.detail > 0 || event.clientX !== 0 || event.clientY !== 0) {
        day = dayAt(event.clientX);
      } else {
        day = pinned ?? safeDays - 1;
      }
    }
    pointerDayRef.current = null;
    const nextPinned = pinned === day ? null : day;
    setPinned(nextPinned);
    if (active === null) {
      focusOn(nextPinned);
    }
  };

  const leave = () => {
    setActive(null);
    focusOn(pinned);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = active ?? pinned ?? safeDays - 1;
    const moves: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      Home: -safeDays,
      End: safeDays,
    };
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setPinned((p) => (p === from ? null : from));
      return;
    }
    if (event.key === 'Escape') {
      setPinned(null);
      setActive(null);
      focusOn(null);
      return;
    }
    const move = moves[event.key];
    if (move === undefined) return;
    event.preventDefault();
    const day = clamp(from + move, 0, safeDays - 1);
    setActive(day);
    focusOn(day);
  };

  const shownDay = active ?? pinned;
  const shownIncidents =
    shownDay === null
      ? []
      : services.flatMap((s) => {
          const incident = s.incidents?.[shownDay];
          return incident ? [{ service: s.name, incident }] : [];
        });
  const shownCheckedCount =
    shownDay === null
      ? 0
      : services.filter((s) => statusOf(s, shownDay) !== 'none').length;

  const shownCheckTotals =
    shownDay === null
      ? { total: 0, ok: 0 }
      : services.reduce(
          (acc, s) => {
            const st = s.dayStats?.[shownDay];
            if (!st) return acc;
            return { total: acc.total + st.checksCount, ok: acc.ok + st.okCount };
          },
          { total: 0, ok: 0 }
        );

  let summary =
    mode === 'slots'
      ? 'Hover or tap a 30-minute bar to inspect recorded activity'
      : 'Hover or tap a day bar (1 bar = 1 UTC day) to inspect recorded activity';
  if (shownDay !== null) {
    const first = shownIncidents[0];
    let what = 'No incidents recorded';
    if (first) {
      what = `${first.service}: ${first.incident.title}${
        shownIncidents.length > 1 ? `, +${shownIncidents.length - 1} more` : ''
      }`;
    } else if (shownCheckedCount === 0) {
      what = `No ${emptyNoun} recorded`;
    } else if (shownCheckTotals.total > 0) {
      what = `${shownCheckTotals.ok}/${shownCheckTotals.total} ${emptyNoun} operational`;
    }
    summary = `${labelForIndex(shownDay)} · ${what}`;
  }

  const pinnedIncidents =
    pinned === null
      ? []
      : services.flatMap((s) => {
          const incident = s.incidents?.[pinned];
          return incident ? [{ service: s.name, incident }] : [];
        });

  const pinnedDaySummaries =
    pinned === null
      ? []
      : services.flatMap((s) => {
          const stats = s.dayStats?.[pinned];
          return stats ? [{ service: s.name, stats }] : [];
        });

  const pinnedCheckedCount =
    pinned === null ? 0 : services.filter((s) => statusOf(s, pinned) !== 'none').length;

  const scopeSuffix = mode === 'slots' ? 'in latest window' : 'today';

  return (
    <section className={styles.card} aria-label={title}>
      <div className={styles.topRow}>
        <div className={styles.titleBlock}>
          <div className={styles.eyebrowRow}>
            <h2 className={styles.title}>{title}</h2>
            {openIssues.length > 0 ? (
              <span className={styles.issueIndicator}>
                <AlertTriangleIcon />
                {openIssues.length} {openIssues.length === 1 ? itemNoun[0] : itemNoun[1]} affected{' '}
                {scopeSuffix}
              </span>
            ) : (
              <span className={styles.okIndicator}>
                <CheckCircleIcon />
                No active issues {scopeSuffix}
              </span>
            )}
          </div>
          <p aria-live="polite" className={styles.summary}>
            {summary}
          </p>
        </div>

        {headerAction && <div className={styles.headerAction}>{headerAction}</div>}
      </div>

      <div
        aria-label={
          mode === 'slots'
            ? `Half-hourly status for the last 24 hours (${safeDays} intervals). Use arrow keys to move between intervals and Enter to inspect one.`
            : `Daily status for the last ${safeDays} days. Use arrow keys to move between days and Enter to inspect one.`
        }
        aria-valuemax={safeDays}
        aria-valuemin={1}
        aria-valuenow={(shownDay ?? safeDays - 1) + 1}
        aria-valuetext={summary}
        className={styles.sliderArea}
        onBlur={leave}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onLostPointerCapture={leave}
        onPointerDown={handlePointerDown}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') leave();
        }}
        onPointerMove={handlePointerMove}
        ref={barsRef}
        role="slider"
        tabIndex={0}
      >
        {services.map((service, row) => {
          const pct = uptimes[row];
          return (
            <div className={row > 0 ? styles.serviceRowSpaced : styles.serviceRow} key={service.id}>
              <div className={styles.serviceMeta}>
                <span className={styles.serviceName}>{service.name}</span>
                <span className={styles.serviceUptime}>
                  {pct === null ? '—' : `${pct.toFixed(2)}%`}
                </span>
              </div>
              <div
                className={`${styles.barTrack} ${safeDays > 31 ? styles.barTrackCompact : ''}`}
                data-row
              >
                {Array.from({ length: safeDays }, (_, day) => {
                  const status = statusOf(service, day);
                  const lit = day === shownDay;
                  const dimmed = shownDay !== null && !lit;
                  return (
                    <div
                      key={day}
                      className={`${styles.bar} ${styles[BAR_CLASS[status]]} ${dimmed ? styles.barDimmed : ''}`}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}

        <div className={styles.axisRow}>
          <span>{mode === 'slots' ? '24h ago' : `${safeDays} days ago`}</span>
          {intervalLabel && <span className={styles.axisHint}>{intervalLabel}</span>}
          <span>{mode === 'slots' ? 'Now (UTC)' : 'Today (UTC)'}</span>
        </div>
      </div>

      <div className={styles.legendRow} aria-label="Status bar legend">
        <span className={styles.legendItem}>
          <span className={`${styles.legendSwatch} ${styles.barUp}`} aria-hidden="true" />
          Operational
        </span>
        <span className={styles.legendItem}>
          <span className={`${styles.legendSwatch} ${styles.barDegraded}`} aria-hidden="true" />
          Degraded
        </span>
        <span className={styles.legendItem}>
          <span className={`${styles.legendSwatch} ${styles.barDown}`} aria-hidden="true" />
          Outage
        </span>
        <span className={styles.legendItem}>
          <span className={`${styles.legendSwatch} ${styles.barNone}`} aria-hidden="true" />
          No data
        </span>
      </div>

      <div className={`${styles.drawerShell} ${pinned !== null ? styles.drawerOpen : ''}`}>
        <div className={styles.drawerInner}>
          {pinned !== null && (
            <div className={styles.drawer}>
              <div className={styles.drawerHead}>
                <p className={styles.drawerDate}>{labelForIndex(pinned)}</p>
                <button
                  aria-label="Close day details"
                  className={styles.closeBtn}
                  onClick={() => {
                    setPinned(null);
                    setActive(null);
                    focusOn(null);
                    barsRef.current?.focus();
                  }}
                  type="button"
                >
                  <CloseIcon />
                </button>
              </div>

              {pinnedIncidents.length === 0 ? (
                <p className={styles.drawerEmpty}>
                  {pinnedCheckedCount > 0
                    ? `No incidents recorded across ${pinnedCheckedCount} checked ${
                        pinnedCheckedCount === 1 ? itemNoun[0] : itemNoun[1]
                      }.`
                    : `No ${emptyNoun} were recorded for this window.`}
                </p>
              ) : (
                pinnedIncidents.map(({ service, incident }) => (
                  <div className={styles.incidentBlock} key={service}>
                    <div className={styles.incidentHead}>
                      <span
                        className={`${styles.incidentBadge} ${
                          incident.status === 'down'
                            ? styles.incidentDown
                            : styles.incidentDegraded
                        }`}
                      >
                        {STATUS_TEXT[incident.status]}
                      </span>
                      <span className={styles.incidentService}>{service}</span>
                      <span className={styles.incidentTitle}>
                        {incident.title}
                        {typeof incident.minutes === 'number' ? ` · ${incident.minutes} min` : ''}
                      </span>
                    </div>

                    {incident.updates.length > 0 && (
                      <ol className={styles.timeline}>
                        {incident.updates.map((update, idx) => (
                          <li className={styles.timelineItem} key={`${update.time}-${idx}`}>
                            <span className={styles.timelineDot} aria-hidden="true" />
                            <span className={styles.timelineTime}>{update.time}</span>
                            <span className={styles.timelineLabel}>{update.label}</span>
                            {update.note && (
                              <span className={styles.timelineNote}>{update.note}</span>
                            )}
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                ))
              )}

              {mode === 'days' && pinnedDaySummaries.length > 0 && (
                <div className={styles.dayBreakdown}>
                  {pinnedDaySummaries.map(({ service, stats }) => (
                    <div className={styles.dayBreakdownRow} key={service}>
                      <div className={styles.dayBreakdownHead}>
                        <span className={styles.dayBreakdownService}>{service}</span>
                        <span className={styles.dayBreakdownCounts}>
                          {stats.okCount}/{stats.checksCount} {emptyNoun} ok
                          {stats.slots ? ' · 00:00–23:30 UTC' : ''}
                        </span>
                      </div>
                      {stats.slots && (
                        <div
                          className={styles.slotStrip}
                          aria-label={`${service} half-hourly probe strip`}
                        >
                          {Array.from({ length: HALF_HOUR_SLOTS_PER_DAY }, (_, slotIdx) => {
                            const slotSt: DayStatus = stats.slots?.[slotIdx] ?? 'none';
                            return (
                              <span
                                key={slotIdx}
                                className={`${styles.slotTick} ${styles[BAR_CLASS[slotSt]]}`}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
