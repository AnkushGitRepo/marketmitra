'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  buildStockSipQuery,
  corpusFieldForTenure,
  DEFAULT_SIP_MIN_AVG_VOLUME,
  DEFAULT_SIP_MIN_MARKET_CAP,
  formatCompactInr,
  formatSignedPercent,
  SEBI_SIP_DISCLAIMER,
  SIP_MARKET_CAP_TIERS,
  SIP_TENURES,
  xirrFieldForTenure,
  type SipBoard,
  type SipMarketCapTier,
  type SipSortKey,
  type SipTenure,
  type StockSipPage,
  type StockSipRow,
} from '@/lib/screener/sipSchema';
import { sipNoMatchMessage } from '@/lib/screener/sipEmptyState';
import { isHosted } from '@/lib/deployment-mode';
import { SECTORS_UNAVAILABLE_LABEL, type ScreenerFacets } from '@/lib/dashboard/screenerSchema';
import { BoardTabs } from './BoardTabs';
import styles from './ScreenerSipView.module.css';

interface ScreenerSipViewProps {
  /** Null when the server did not fetch it: the tab then loads its own. */
  readonly initialPage: StockSipPage | null;
  readonly facets: ScreenerFacets;
  readonly boardCounts?: { readonly mainboard: number; readonly sme: number };
}

const MAX_PRICE_PRESETS = [
  { label: 'Any price', value: '' },
  { label: '≤ ₹1,000', value: '1000' },
  { label: '≤ ₹3,000', value: '3000' },
  { label: '≤ ₹5,000', value: '5000' },
] as const;

const PAGE_SIZE = 50;
const UNAVAILABLE_PAGE: StockSipPage = { rows: [], total: 0, unavailable: true };

function formatVol(vol: number | null): string {
  if (vol === null || !Number.isFinite(vol)) return '—';
  if (vol >= 1e6) return `${(vol / 1e6).toFixed(2)}M`;
  if (vol >= 1e3) return `${(vol / 1e3).toFixed(1)}K`;
  return String(vol);
}

/** Historical whole-share Stock SIP Return Screener (`/screener?tab=sip`). */
export function ScreenerSipView({ initialPage, facets, boardCounts }: ScreenerSipViewProps) {
  const [tenure, setTenure] = useState<SipTenure>('5Y');
  const [board, setBoard] = useState<SipBoard>('mainboard');
  const [sector, setSector] = useState<string>('');
  const [tier, setTier] = useState<SipMarketCapTier | ''>('');
  const [maxPrice, setMaxPrice] = useState<string>('');
  const [searchInput, setSearchInput] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [applyQualityFloor, setApplyQualityFloor] = useState<boolean>(true);
  const [sortBy, setSortBy] = useState<SipSortKey>('sip_xirr_5y');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [pageIdx, setPageIdx] = useState<number>(0);

  const [data, setData] = useState<StockSipPage>(initialPage ?? { rows: [], total: 0 });
  const [loading, setLoading] = useState<boolean>(initialPage === null);
  // True until the first answer, so an empty table is not read as "no stocks match".
  const [waiting, setWaiting] = useState<boolean>(initialPage === null);
  const [attempt, setAttempt] = useState<number>(0);

  const isFirstRender = useRef(initialPage !== null);
  const abortRef = useRef<AbortController | null>(null);

  // Debounce text search before hitting the API.
  useEffect(() => {
    const timer = setTimeout(() => {
      setPageIdx(0);
      setSearchQuery(searchInput.trim());
    }, 240);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const parsedMaxPrice = maxPrice.trim() ? Number(maxPrice.trim()) : undefined;
    const validMaxPrice =
      parsedMaxPrice !== undefined && Number.isFinite(parsedMaxPrice) && parsedMaxPrice > 0
        ? parsedMaxPrice
        : undefined;

    const qs = buildStockSipQuery({
      sector: sector || undefined,
      market_cap_tier: tier || undefined,
      min_market_cap: applyQualityFloor ? DEFAULT_SIP_MIN_MARKET_CAP : 0,
      min_avg_volume: applyQualityFloor ? DEFAULT_SIP_MIN_AVG_VOLUME : 0,
      max_price: validMaxPrice,
      search: searchQuery || undefined,
      board,
      sort_by: sortBy,
      order,
      limit: PAGE_SIZE,
      offset: pageIdx * PAGE_SIZE,
    });

    setLoading(true);

    fetch(`/api/screener/sip?${qs}`, { signal: ctrl.signal })
      .then(async (res) => {
        const json = (await res.json()) as {
          success?: boolean;
          data?: StockSipPage;
        };
        if (!res.ok || !json.success || !json.data) {
          throw new Error(`Stock SIP screener: HTTP ${res.status}`);
        }
        setData(json.data);
      })
      .catch((err: unknown) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        // The previous filter's rows must not stay under the new selection.
        setData(UNAVAILABLE_PAGE);
      })
      .finally(() => {
        if (abortRef.current !== ctrl) return;
        setLoading(false);
        setWaiting(false);
      });

    return () => ctrl.abort();
  }, [board, sector, tier, maxPrice, searchQuery, applyQualityFloor, sortBy, order, pageIdx, attempt]);

  const handleTenureChange = (next: SipTenure) => {
    setTenure(next);
    setSortBy(xirrFieldForTenure(next));
    setOrder('desc');
    setPageIdx(0);
  };

  const handleSort = (col: SipSortKey) => {
    if (sortBy === col) {
      setOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setOrder('desc');
    }
    setPageIdx(0);
  };

  const resetFilters = () => {
    setTenure('5Y');
    setBoard('mainboard');
    setSector('');
    setTier('');
    setMaxPrice('');
    setSearchInput('');
    setSearchQuery('');
    setApplyQualityFloor(true);
    setSortBy('sip_xirr_5y');
    setOrder('desc');
    setPageIdx(0);
  };

  const activeXirrKey = xirrFieldForTenure(tenure);
  const activeCorpusKey = corpusFieldForTenure(tenure);
  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));

  const renderSortButton = (col: SipSortKey, label: string) => {
    const active = sortBy === col;
    return (
      <button type="button" className={styles.sortBtn} onClick={() => handleSort(col)}>
        {label}{' '}
        <span className={active ? styles.arrowOn : styles.arrow} aria-hidden="true">
          {active ? (order === 'desc' ? '↓' : '↑') : '↕'}
        </span>
      </button>
    );
  };

  return (
    <div className={styles.root}>
      <section className={styles.card} aria-label="Historical SIP return filters">
        <div className={styles.topRow}>
          <BoardTabs
            value={board}
            counts={boardCounts}
            onChange={(next) => {
              setBoard(next);
              setPageIdx(0);
            }}
          />
          <div className={styles.tenurePills} role="group" aria-label="SIP tenure">
            {SIP_TENURES.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={tenure === t}
                className={`${styles.pill} ${tenure === t ? styles.pillActive : ''}`}
                onClick={() => handleTenureChange(t)}
              >
                {t} SIP XIRR
              </button>
            ))}
          </div>
        </div>

        <div className={styles.controlsGrid}>
          <label className={styles.field}>
            <span className={styles.label}>Search ticker or company</span>
            <input
              type="search"
              className={styles.input}
              placeholder="e.g. TCS, HDFC Bank"
              maxLength={80}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Sector</span>
            <select
              className={styles.input}
              value={sector}
              onChange={(e) => {
                setSector(e.target.value);
                setPageIdx(0);
              }}
            >
              <option value="">{facets.unavailable ? SECTORS_UNAVAILABLE_LABEL : 'All sectors'}</option>
              {facets.sectors.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Market cap tier</span>
            <select
              className={styles.input}
              value={tier}
              onChange={(e) => {
                setTier((e.target.value as SipMarketCapTier | '') ?? '');
                setPageIdx(0);
              }}
            >
              <option value="">All tiers</option>
              {SIP_MARKET_CAP_TIERS.map((m) => (
                <option key={m} value={m}>
                  {m} cap
                </option>
              ))}
            </select>
          </label>

          <div className={styles.field}>
            <span className={styles.label}>Max share price (₹)</span>
            <div className={styles.priceRow}>
              <input
                type="number"
                min={1}
                step={50}
                className={styles.input}
                placeholder="Any ₹"
                value={maxPrice}
                onChange={(e) => {
                  setMaxPrice(e.target.value);
                  setPageIdx(0);
                }}
              />
              <div className={styles.pricePresets}>
                {MAX_PRICE_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className={`${styles.tinyPill} ${maxPrice === p.value ? styles.tinyPillActive : ''}`}
                    onClick={() => {
                      setMaxPrice(p.value);
                      setPageIdx(0);
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className={styles.bottomBar}>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={applyQualityFloor}
              onChange={(e) => {
                setApplyQualityFloor(e.target.checked);
                setPageIdx(0);
              }}
            />
            <span>
              Institutional quality floor (MCap ≥ ₹1,000 Cr &amp; Avg Vol ≥ 50k/day)
            </span>
          </label>
          <button type="button" className={styles.resetBtn} onClick={resetFilters}>
            Reset filters
          </button>
        </div>
      </section>

      <div className={styles.resultsBar}>
        <p className={styles.count}>
          Historical SIP Return Screener
          {!data.unavailable && !waiting && (
            <>
              {' · '}
              <strong>{data.total.toLocaleString('en-IN')}</strong> stocks matching
            </>
          )}
        </p>
        <span className={styles.baselineTag}>₹5,000/mo whole-share baseline</span>
      </div>

      {waiting ? (
        <div className={styles.empty} role="status" aria-busy="true">
          <p className={styles.emptyBody}>Loading SIP returns…</p>
        </div>
      ) : data.unavailable ? (
        <div className={styles.empty} role="alert" aria-busy={loading}>
          <h2 className={styles.emptyTitle}>The Stock SIP data is not available right now</h2>
          <p className={styles.emptyBody}>This does not mean that no stocks match. Try again in a moment.</p>
          <button type="button" className={styles.resetBtn} onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : data.rows.length === 0 ? (
        <div className={styles.empty}>
          <h2 className={styles.emptyTitle}>No Stock SIP records match right now</h2>
          <p className={styles.emptyBody}>
            {sipNoMatchMessage({
              hosted: isHosted(),
              narrowed: Boolean(sector || tier || maxPrice || searchQuery),
              qualityFloor: applyQualityFloor,
            })}
          </p>
          <button type="button" className={styles.resetBtn} onClick={resetFilters}>
            Reset filters
          </button>
        </div>
      ) : (
        <>
          <div className={`${styles.scroll} ${loading ? styles.loading : ''}`} aria-busy={loading}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={`${styles.th} ${styles.company}`} scope="col">
                    Company
                  </th>
                  <th className={styles.th} scope="col">
                    Sector
                  </th>
                  <th className={styles.th} scope="col">
                    Tier
                  </th>
                  <th className={`${styles.th} ${styles.num}`} scope="col">
                    {renderSortButton('market_cap', 'MCap')}
                  </th>
                  <th className={`${styles.th} ${styles.num}`} scope="col">
                    {renderSortButton('current_price', 'Price')}
                  </th>
                  <th className={`${styles.th} ${styles.num} ${styles.hl}`} scope="col">
                    {renderSortButton(activeXirrKey, `${tenure} SIP XIRR`)}
                  </th>
                  <th className={`${styles.th} ${styles.num}`} scope="col">
                    {renderSortButton(activeCorpusKey, `₹5k/mo (${tenure})`)}
                  </th>
                  <th className={`${styles.th} ${styles.num}`} scope="col">
                    {renderSortButton('max_sip_drawdown_5y', '5Y Max DD')}
                  </th>
                  <th className={`${styles.th} ${styles.num}`} scope="col">
                    {renderSortButton('nifty50_sip_alpha_5y', 'vs Nifty (5Y)')}
                  </th>
                  <th className={`${styles.th} ${styles.num}`} scope="col">
                    {renderSortButton('rolling_3y_consistency_pct', '3Y Consistency')}
                  </th>
                  <th className={`${styles.th} ${styles.num}`} scope="col">
                    {renderSortButton('avg_daily_volume', 'Avg Vol')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row: StockSipRow) => {
                  const xirr = row[activeXirrKey] as number | null;
                  const corpus = row[activeCorpusKey] as number | null;
                  return (
                    <tr key={row.symbol} className={styles.row}>
                      <th scope="row" className={`${styles.td} ${styles.company} ${styles.rowHead}`}>
                        <Link href={`/stock/${encodeURIComponent(row.symbol)}`} className={styles.link}>
                          {row.company_name ?? row.symbol}
                          <span className={styles.symbol}> · {row.symbol}</span>
                        </Link>
                        {row.min_single_share_sip !== null && (
                          <span className={styles.subMeta}>
                            Min ~₹{row.min_single_share_sip.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/mo for 1 share
                          </span>
                        )}
                      </th>
                      <td className={`${styles.td} ${styles.sector}`}>{row.sector ?? '—'}</td>
                      <td className={styles.td}>{row.market_cap_tier ?? '—'}</td>
                      <td className={`${styles.td} ${styles.num}`}>
                        {row.market_cap !== null
                          ? `₹${row.market_cap.toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`
                          : '—'}
                      </td>
                      <td className={`${styles.td} ${styles.num}`}>
                        {row.current_price !== null
                          ? `₹${row.current_price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
                          : '—'}
                      </td>
                      <td className={`${styles.td} ${styles.num} ${styles.hl}`}>
                        <span
                          className={
                            xirr !== null && xirr >= 0 ? styles.xirrGain : styles.xirrLoss
                          }
                        >
                          {formatSignedPercent(xirr)}
                        </span>
                      </td>
                      <td className={`${styles.td} ${styles.num}`}>{formatCompactInr(corpus)}</td>
                      <td className={`${styles.td} ${styles.num} ${styles.loss}`}>
                        {formatSignedPercent(row.max_sip_drawdown_5y)}
                      </td>
                      <td
                        className={`${styles.td} ${styles.num} ${
                          row.nifty50_sip_alpha_5y !== null && row.nifty50_sip_alpha_5y >= 0
                            ? styles.gain
                            : styles.loss
                        }`}
                      >
                        {formatSignedPercent(row.nifty50_sip_alpha_5y)}
                      </td>
                      <td className={`${styles.td} ${styles.num}`}>
                        {row.rolling_3y_consistency_pct !== null
                          ? `${row.rolling_3y_consistency_pct.toFixed(0)}%`
                          : '—'}
                      </td>
                      <td className={`${styles.td} ${styles.num}`}>
                        {formatVol(row.avg_daily_volume)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <ul className={`${styles.mobileList} ${loading ? styles.loading : ''}`} aria-busy={loading}>
            {data.rows.map((row) => {
              const xirr = row[activeXirrKey] as number | null;
              const corpus = row[activeCorpusKey] as number | null;
              return (
                <li key={row.symbol} className={styles.mobileCard}>
                  <Link href={`/stock/${encodeURIComponent(row.symbol)}`} className={styles.mobileLink}>
                    <div className={styles.mobileTop}>
                      <div>
                        <p className={styles.mobileName}>{row.company_name ?? row.symbol}</p>
                        <p className={styles.mobileSub}>
                          {row.symbol} {row.sector ? `· ${row.sector}` : ''}
                        </p>
                      </div>
                      <span className={xirr !== null && xirr >= 0 ? styles.xirrGain : styles.xirrLoss}>
                        {formatSignedPercent(xirr)} ({tenure})
                      </span>
                    </div>
                    <dl className={styles.mobileStats}>
                      <div>
                        <dt>₹5k/mo →</dt>
                        <dd>{formatCompactInr(corpus)}</dd>
                      </div>
                      <div>
                        <dt>5Y Max DD</dt>
                        <dd>{formatSignedPercent(row.max_sip_drawdown_5y)}</dd>
                      </div>
                      <div>
                        <dt>vs Nifty</dt>
                        <dd>{formatSignedPercent(row.nifty50_sip_alpha_5y)}</dd>
                      </div>
                      <div>
                        <dt>Price</dt>
                        <dd>
                          {row.current_price !== null
                            ? `₹${row.current_price.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
                            : '—'}
                        </dd>
                      </div>
                    </dl>
                  </Link>
                </li>
              );
            })}
          </ul>

          {totalPages > 1 && (
            <div className={styles.pagination}>
              <p className={styles.pageInfo}>
                Page {pageIdx + 1} of {totalPages}
              </p>
              <div className={styles.pageBtns}>
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={pageIdx === 0 || loading}
                  onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={pageIdx + 1 >= totalPages || loading}
                  onClick={() => setPageIdx((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <p className={styles.footnote}>{SEBI_SIP_DISCLAIMER}</p>
    </div>
  );
}
