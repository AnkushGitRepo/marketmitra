'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FilterSheet } from '@/components/screener/FilterSheet';
import { MobileActionBar } from '@/components/screener/MobileActionBar';
import { useScreenerFacets } from '@/components/screener/useScreenerFacets';
import { ScreenerToolbar } from '@/components/screener/ScreenerToolbar';
import type { DraftKey } from '@/components/screener/FilterFields';
import {
  buildScreenerQuery,
  type RangeFieldKey,
  type ScreenerFacets,
  type ScreenerFilters,
  type ScreenerResultRow,
} from '@/lib/dashboard/screenerSchema';
import { isUntouchedSizeDefault } from '@/lib/screener/defaults';
import { buildFilters, describeFilters, draftFromFilters, withoutKeys, type Draft } from '@/lib/screener/draft';
import type { ScreenerPreset } from '@/lib/screener/presets';
import { activeFilterCount, cardMetricKeys, highlightedKeys, parseSortValue, sortStateOf, sortValueOf } from '@/lib/screener/view';
import { ScreenerResults } from './ScreenerResults';
import { pageCountFor, pageToReload } from './pageMath';

interface ScreenerPageClientProps {
  initialResults: ScreenerResultRow[];
  initialTotal: number;
  /** Set when the server could not reach the data service, so the empty table is an outage, not "no matches". */
  initialError?: string;
  initialFilters: ScreenerFilters;
  initialPage: number;
  initialPageSize: number;
  facets: ScreenerFacets;
  boardCounts?: { mainboard: number; sme: number };
  fundamentalsReady: boolean;
  /** When the latest price run happened; rows older than it show their own date. */
  pricesAsOf: string | null;
}

const PAGE_PATH = '/screener';
// What "Clear all" returns to: every company, biggest first.
const CLEARED: ScreenerFilters = { board: 'all', sort_by: 'market_cap' };
/** Typing pauses this long before the screen re-runs. */
const DEBOUNCE_MS = 300;

export function ScreenerPageClient({
  initialResults,
  initialTotal,
  initialError,
  initialFilters,
  initialPage,
  initialPageSize,
  facets,
  boardCounts,
  fundamentalsReady,
  pricesAsOf,
}: ScreenerPageClientProps) {
  const [draft, setDraft] = useState<Draft>(() => draftFromFilters(initialFilters));
  const [applied, setApplied] = useState<ScreenerFilters>(initialFilters);
  const [page, setPage] = useState(initialPage);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [data, setData] = useState({ rows: initialResults, total: initialTotal });
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [loading, setLoading] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Only the newest request may update the screen (fast typing, slow network).
  const requestId = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const shownFacets = useScreenerFacets(facets, draft);
  // The debounced callback must see the filters applied *now*, not those from when it was scheduled.
  const appliedRef = useRef(initialFilters);
  const pageSizeRef = useRef(initialPageSize);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      inFlight.current?.abort();
    },
    []
  );

  const load = useCallback(async (filters: ScreenerFilters, nextPage: number, nextSize: number) => {
    const id = ++requestId.current;
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    setLoading(true);
    setError(null);
    let index = nextPage;
    try {
      // Twice at most: a page past the end is followed by the last page that has rows.
      for (;;) {
        const query = buildScreenerQuery({ ...filters, limit: nextSize, offset: index * nextSize });
        const response = await fetch(`/api/screener?${query}`, { signal: controller.signal });
        if (id !== requestId.current) return;
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          setError(payload?.message ?? 'Could not run that screen.');
          return;
        }
        const rows = (await response.json()) as ScreenerResultRow[];
        const total = Number(response.headers.get('x-total-count'));
        if (id !== requestId.current) return;
        const matches = Number.isFinite(total) ? total : rows.length;
        const last = pageToReload({ rows: rows.length, total: matches, pageSize: nextSize, page: index });
        if (last !== null) {
          index = last;
          continue;
        }
        setData({ rows, total: matches });
        appliedRef.current = filters;
        pageSizeRef.current = nextSize;
        setApplied(filters);
        setPage(index);
        setPageSize(nextSize);
        // Keep the URL shareable and reload-safe without a server round trip.
        // A screen can finish while the SIP tab is showing; the URL keeps saying which tab that is.
        const tab = new URLSearchParams(window.location.search).get('tab');
        window.history.replaceState(null, '', `${PAGE_PATH}?${query}${tab ? `&tab=${encodeURIComponent(tab)}` : ''}`);
        return;
      }
    } catch {
      if (id === requestId.current) setError('Could not reach the screener. Try again in a moment.');
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  const cancelPending = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  /** Validates a draft and runs it. An invalid draft is reported and does not query. */
  const applyDraft = useCallback(
    (next: Draft) => {
      const built = buildFilters(next, appliedRef.current);
      if (!built.ok) {
        setError(built.error);
        return;
      }
      setError(null);
      if (buildScreenerQuery(built.filters) === buildScreenerQuery(appliedRef.current)) return;
      setActivePresetId(null);
      void load(built.filters, 0, pageSizeRef.current);
    },
    [load]
  );

  const handleChange = (key: DraftKey, value: string) => {
    // SME companies are small, so the opening screen's size floor would hide nearly all of them: step it aside.
    const dropSizeFloor = key === 'board' && value === 'sme' && isUntouchedSizeDefault(appliedRef.current);
    const next: Draft = { ...draft, [key]: value, ...(key === 'sector' ? { industry: '' } : {}), ...(dropSizeFloor ? { market_cap_min: '' } : {}) };
    setDraft(next);

    cancelPending();
    // Dropdowns apply at once; text and number inputs wait for a pause in typing.
    const delay = key === 'board' || key === 'sector' || key === 'industry' ? 0 : DEBOUNCE_MS;
    timer.current = setTimeout(() => applyDraft(next), delay);
  };

  const syncDraft = (filters: ScreenerFilters) => setDraft(draftFromFilters(filters));

  const handleClear = () => {
    cancelPending();
    setActivePresetId(null);
    setError(null);
    syncDraft(CLEARED);
    void load(CLEARED, 0, pageSize);
  };

  const handlePreset = (preset: ScreenerPreset) => {
    cancelPending();
    setActivePresetId(preset.id);
    setError(null);
    // A quick screen narrows the criteria, not the board the user chose.
    const filters: ScreenerFilters = { ...preset.filters, board: appliedRef.current.board ?? 'all' };
    syncDraft(filters);
    void load(filters, 0, pageSize);
  };

  const handleSort = (key: RangeFieldKey) => {
    cancelPending();
    const current = sortStateOf(applied);
    const dir = current.key === key && current.dir === 'desc' ? 'asc' : 'desc';
    void load({ ...applied, sort_by: key, order: dir }, 0, pageSize);
  };

  const handleSortValue = (value: string) => {
    const parsed = parseSortValue(value);
    if (!parsed) return;
    cancelPending();
    void load({ ...applied, ...parsed }, 0, pageSize);
  };

  const handleRemoveChip = (keys: (keyof ScreenerFilters)[]) => {
    cancelPending();
    // Dismissing the board chip means "all boards"; a missing board would mean main board only.
    const next = keys.includes('board') ? { ...applied, board: 'all' as const } : withoutKeys(applied, keys);
    setActivePresetId(null);
    setError(null);
    syncDraft(next);
    void load(next, 0, pageSize);
  };

  const chips = describeFilters(applied);
  const highlighted = highlightedKeys(applied);
  // The export ignores paging, so it carries the filters + sort only.
  const csvHref = `/api/screener/export?${buildScreenerQuery(applied)}`;
  const lastPage = pageCountFor(data.total, pageSize) - 1;

  return (
    <>
      <ScreenerToolbar
        draft={draft}
        facets={shownFacets}
        boardCounts={boardCounts}
        industries={shownFacets.industries}
        chips={chips}
        activePresetId={activePresetId}
        fundamentalsReady={fundamentalsReady}
        loading={loading}
        error={error}
        onChange={handleChange}
        onPreset={handlePreset}
        onRemoveChip={handleRemoveChip}
        onClear={handleClear}
      />

      <ScreenerResults
        rows={data.rows}
        total={data.total}
        page={Math.min(page, lastPage)}
        pageSize={pageSize}
        sort={sortStateOf(applied)}
        highlighted={highlighted}
        cardMetrics={cardMetricKeys(applied)}
        loading={loading}
        csvHref={csvHref}
        pricesAsOf={pricesAsOf}
        onSort={handleSort}
        onPageChange={(next) => void load(applied, next, pageSize)}
        onPageSizeChange={(size) => void load(applied, 0, size)}
        onClear={handleClear}
      />

      <MobileActionBar
        activeCount={activeFilterCount(applied)}
        sortValue={sortValueOf(applied)}
        onOpenFilters={() => setSheetOpen(true)}
        onSortChange={handleSortValue}
      />
      <FilterSheet
        open={sheetOpen}
        draft={draft}
        facets={shownFacets}
        industries={shownFacets.industries}
        total={data.total}
        loading={loading}
        error={error}
        onChange={handleChange}
        onClear={handleClear}
        onClose={() => setSheetOpen(false)}
      />
    </>
  );
}
