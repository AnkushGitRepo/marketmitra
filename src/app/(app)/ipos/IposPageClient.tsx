'use client';

import type { CachedIpoBrief } from '@/lib/ai/ipoBriefCache';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { DataUnavailable } from '@/components/common/DataUnavailable';
import { InfoPopover } from '@/components/common/InfoPopover';
import { LiveStatus } from '@/components/common/LiveStatus';
import type { Ipo } from '@/lib/dashboard/iposApi';
import type { IpoWatchParams } from '@/lib/alerts/types';
import {
  defaultGroup,
  filterIpos,
  groupCounts,
  ipoQueryString,
  paginate,
  parseIpoQuery,
  typeCounts,
  type IpoQuery,
} from '@/lib/dashboard/ipoFilters';
import { IpoCard } from '@/components/ipos/IpoCard';
import { IpoFilterBar } from '@/components/ipos/IpoFilterBar';
import { IpoPagination } from './IpoPagination';
import styles from './page.module.css';

interface IposPageClientProps {
  ipos: Ipo[];
  /** True when the list could not be loaded, which is not the same as there being no IPOs. */
  unavailable: boolean;
  /** Today's date in India (YYYY-MM-DD), computed on the server. */
  today: string;
  initialWatch: IpoWatchParams | null;
  aiKeyAvailable: boolean;
  /** Latest stored brief content per IPO slug. */
  briefs: Readonly<Record<string, CachedIpoBrief>>;
}

const DEFAULT_WATCH: IpoWatchParams = {
  triggers: { opens: true, lastDay: true, allotmentListing: false },
  ipoType: 'all',
};

export function IposPageClient({ ipos, unavailable, today, initialWatch, aiKeyAvailable, briefs }: IposPageClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [watchOpen, setWatchOpen] = useState(false);
  const [watch, setWatch] = useState<IpoWatchParams>(initialWatch ?? DEFAULT_WATCH);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const watchOn = initialWatch !== null;

  // The URL is the source of truth for the view, so a filtered page can be
  // shared or reloaded. State mirrors it; history.replaceState keeps the address
  // bar in sync without a server round-trip (the data is already on the page).
  const [query, setQuery] = useState<IpoQuery>(() => parseIpoQuery(searchParams));
  const update = (next: Partial<IpoQuery>) => {
    // Changing a tab, the type or the page size always returns to the first page.
    const resetsPage = 'group' in next || 'type' in next || 'pageSize' in next;
    const merged: IpoQuery = { ...query, ...(resetsPage ? { page: 0 } : {}), ...next };
    setQuery(merged);
    const qs = ipoQueryString(merged);
    window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
  };

  const groups = useMemo(() => groupCounts(ipos, query.type, today), [ipos, query.type, today]);
  // Open on the first tab that has IPOs, so the page is never an empty "Live" list while issues exist elsewhere.
  const group = query.group ?? defaultGroup(groups);
  const types = useMemo(() => typeCounts(ipos, group, today), [ipos, group, today]);
  const filtered = useMemo(() => filterIpos(ipos, { group, type: query.type }, today), [ipos, group, query.type, today]);
  const paged = paginate(filtered, query.page, query.pageSize);

  const saveWatch = async () => {
    setSaving(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      const res = await fetch('/api/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'ipo_watch', params: watch }),
      });
      if (res.ok) {
        setWatchOpen(false);
        setSaveNotice('IPO alerts saved.');
        router.refresh();
      } else {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setSaveError(body?.error ?? 'Could not save your IPO alert. Try again.');
      }
    } catch {
      setSaveError('Could not reach the server. Your IPO alert was not saved.');
    } finally {
      setSaving(false);
    }
  };

  const setTrigger = (key: keyof IpoWatchParams['triggers'], value: boolean) =>
    setWatch((w) => ({ ...w, triggers: { ...w.triggers, [key]: value } }));

  return (
    <>
      <div className={styles.header}>
        <div>
          <p className={styles.eyebrow}>IPOs</p>
          <div className={styles.titleRow}>
            <h1 className={styles.h1}>IPO tracker</h1>
            <InfoPopover label="About this data">
              <p>
                Calendar, subscription, and grey-market premium for mainboard &amp; SME IPOs. GMP is an{' '}
                <em>unofficial grey-market estimate</em> compiled by a third-party tracker: not from any exchange, and
                not a prediction.
              </p>
            </InfoPopover>
          </div>
        </div>
        <button
          type="button"
          className={`${styles.watchToggle} ${watchOn ? styles.watchToggleOn : ''}`}
          aria-expanded={watchOpen}
          onClick={() => setWatchOpen((v) => !v)}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
          <span>{watchOn ? 'IPO alerts on' : 'Notify me'}</span>
        </button>
      </div>
      <LiveStatus>{saveNotice}</LiveStatus>

      {watchOpen && (
        <div className={styles.watchPanel}>
          <p className={styles.watchPanelTitle}>Notify me when an IPO…</p>
          <label className={styles.check}>
            <input type="checkbox" checked={watch.triggers.opens} onChange={(e) => setTrigger('opens', e.target.checked)} />
            opens for subscription
          </label>
          <label className={styles.check}>
            <input type="checkbox" checked={watch.triggers.lastDay} onChange={(e) => setTrigger('lastDay', e.target.checked)} />
            is on its last day to apply
          </label>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={watch.triggers.allotmentListing}
              onChange={(e) => setTrigger('allotmentListing', e.target.checked)}
            />
            reaches allotment / listing day
          </label>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={watch.ipoType === 'mainboard'}
              onChange={(e) => setWatch((w) => ({ ...w, ipoType: e.target.checked ? 'mainboard' : 'all' }))}
            />
            mainboard IPOs only
          </label>
          <div className={styles.watchActions}>
            <button type="button" className={styles.btnSmall} onClick={saveWatch} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
          {saveError && (
            <p className={styles.watchError} role="alert">
              {saveError}
            </p>
          )}
        </div>
      )}

      {unavailable ? (
        <DataUnavailable>The IPO list could not be loaded just now.</DataUnavailable>
      ) : ipos.length === 0 ? (
        <div className={styles.emptyCard}>
          <p className={styles.emptyTitle}>No IPO data right now</p>
          <p className={styles.emptyText}>The tracker refreshes periodically. Check back shortly.</p>
        </div>
      ) : (
        <>
          <IpoFilterBar
            group={group}
            type={query.type}
            groupCounts={groups}
            typeCounts={types}
            onGroup={(g) => update({ group: g })}
            onType={(t) => update({ type: t })}
          />
          <LiveStatus>
            {paged.total === 0 ? 'No IPOs match this filter.' : `Showing ${paged.items.length} of ${paged.total} IPOs`}
          </LiveStatus>

          {paged.total === 0 ? (
            <div className={styles.emptyCard}>
              <p className={styles.emptyTitle}>No IPOs here</p>
              <p className={styles.emptyText}>
                {query.type !== 'all' ? 'Try a different type or tab.' : 'Nothing to show in this tab right now.'}
              </p>
              {query.type !== 'all' && (
                <button type="button" className={styles.btnSmall} onClick={() => update({ type: 'all' })}>
                  Show all types
                </button>
              )}
            </div>
          ) : (
            <>
              <ul className={styles.list}>
                {paged.items.map((ipo) => (
                  <IpoCard key={ipo.slug} ipo={ipo} today={today} aiKeyAvailable={aiKeyAvailable} brief={briefs[ipo.slug] ?? null} />
                ))}
              </ul>
              <IpoPagination
                page={paged.page}
                pageSize={query.pageSize}
                total={paged.total}
                onPageChange={(page) => update({ page })}
                onPageSizeChange={(pageSize) => update({ pageSize })}
              />
            </>
          )}
        </>
      )}
    </>
  );
}
