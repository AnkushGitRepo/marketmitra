'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  corpusFieldForTenure,
  formatCompactInr,
  formatSignedPercent,
  xirrFieldForTenure,
  type StockSipRow,
} from '@/lib/screener/sipSchema';
import {
  fetchSipLeaderboard,
  loadingSipView,
  settledSipView,
  sipEmptyMessage,
  type SipLeaderboardView,
} from '@/lib/dashboard/sipLeaderboard';
import { CompanyLogo } from './CompanyLogo';
import { SECTORS_UNAVAILABLE_LABEL } from '@/lib/dashboard/screenerSchema';
import styles from './HistoricalStockSipCard.module.css';

type CardTenure = '3Y' | '5Y' | '10Y';
const CARD_TENURES: readonly CardTenure[] = ['3Y', '5Y', '10Y'];

interface HistoricalStockSipCardProps {
  /** `null` when the server could not load them (#888). */
  readonly initialRows: StockSipRow[] | null;
  readonly sectors: readonly string[];
  /** The sector list could not be loaded, so the filter is not simply empty. */
  readonly sectorsUnavailable?: boolean;
}

/** Compact `/dashboard` bento card: top 5 historical whole-share Stock SIP performers by XIRR. */
export function HistoricalStockSipCard({ initialRows, sectors, sectorsUnavailable = false }: HistoricalStockSipCardProps) {
  const [tenure, setTenure] = useState<CardTenure>('5Y');
  const [sector, setSector] = useState<string>('');
  const [fetched, setFetched] = useState<SipLeaderboardView>(() => settledSipView(initialRows));

  const serverRows = initialRows?.length ? initialRows : null;
  const isDefaultView = tenure === '5Y' && sector === '' && serverRows !== null;
  const view: SipLeaderboardView = isDefaultView ? settledSipView(serverRows) : fetched;
  const { rows } = view;
  const loading = view.status === 'loading';
  const abortRef = useRef<AbortController | null>(null);
  const sectorRef = useRef<HTMLSelectElement | null>(null);

  const loadLeaderboard = (nextTenure: CardTenure, nextSector: string) => {
    abortRef.current?.abort();
    if (nextTenure === '5Y' && nextSector === '' && serverRows) {
      // The server rows are the default view; drop any loading or error state left by another filter.
      setFetched(settledSipView(serverRows));
      return;
    }

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const qs = new URLSearchParams({
      tenure: nextTenure,
      sort_by: xirrFieldForTenure(nextTenure),
      order: 'desc',
      limit: '5',
    });
    if (nextSector) qs.set('sector', nextSector);

    setFetched(loadingSipView);
    fetchSipLeaderboard(`/api/screener/sip?${qs.toString()}`, ctrl.signal)
      .then((nextRows) => {
        if (!ctrl.signal.aborted) setFetched(settledSipView(nextRows));
      })
      .catch(() => {
        // A superseded request is aborted on purpose; only the live one may report a failure.
        if (!ctrl.signal.aborted) setFetched(settledSipView(null));
      });
  };

  useEffect(() => () => abortRef.current?.abort(), []);

  const xirrKey = xirrFieldForTenure(tenure);
  const corpusKey = corpusFieldForTenure(tenure);

  return (
    <section className={styles.card} aria-label="Historical Stock SIP Returns">
      <div className={styles.head}>
        <div>
          <h2 className={styles.title}>Historical stock SIP returns</h2>
          <p className={styles.subtitle}>₹5,000/mo whole-share simulation · MCap ≥ ₹1,000 Cr</p>
        </div>
        <Link href="/screener?tab=sip" className={styles.link}>
          Explore SIP Screener →
        </Link>
      </div>

      <div className={styles.controls}>
        <div className={styles.pills} role="group" aria-label="SIP lookback tenure">
          {CARD_TENURES.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tenure === t}
              className={`${styles.pill} ${tenure === t ? styles.pillActive : ''}`}
              onClick={() => {
                setTenure(t);
                loadLeaderboard(t, sector);
              }}
            >
              {t}
            </button>
          ))}
        </div>

        <label className={styles.sectorWrap}>
          <span className={styles.srOnly}>Filter by sector</span>
          <select
            ref={sectorRef}
            className={styles.select}
            value={sector}
            onChange={(e) => {
              const nextSector = e.target.value;
              setSector(nextSector);
              loadLeaderboard(tenure, nextSector);
            }}
            aria-label="Sector filter"
          >
            <option value="">{sectorsUnavailable ? SECTORS_UNAVAILABLE_LABEL : 'All sectors'}</option>
            {sectors.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>

      {view.status === 'error' ? (
        <div className={styles.error} role="alert">
          <p className={styles.errorText}>The Stock SIP data is not available right now.</p>
          <button type="button" className={styles.retry} onClick={() => {
            // The button goes away while loading; keep keyboard focus on the filter.
            sectorRef.current?.focus();
            loadLeaderboard(tenure, sector);
          }}>
            Try again
          </button>
        </div>
      ) : loading && rows.length === 0 ? (
        <p className={styles.empty} role="status">
          Loading…
        </p>
      ) : rows.length === 0 ? (
        <p className={styles.empty} role="status">
          {sipEmptyMessage(sector)}
        </p>
      ) : (
        <ul className={`${styles.list} ${loading ? styles.loading : ''}`} aria-busy={loading}>
          {rows.slice(0, 5).map((row) => {
            const xirr = row[xirrKey] as number | null;
            const corpus = row[corpusKey] as number | null;
            const positive = xirr !== null && xirr >= 0;
            return (
              <li key={row.symbol}>
                <Link href={`/stock/${encodeURIComponent(row.symbol)}`} className={styles.row}>
                  <div className={styles.avatar}>
                    <CompanyLogo symbol={row.symbol} size={20} />
                  </div>
                  <div className={styles.info}>
                    <p className={styles.name}>
                      {row.company_name ?? row.symbol}{' '}
                      <span className={styles.ticker}>· {row.symbol}</span>
                    </p>
                    <p className={styles.meta}>
                      {row.sector ?? 'NSE'}
                      {row.max_sip_drawdown_5y !== null
                        ? ` · 5Y Max DD ${formatSignedPercent(row.max_sip_drawdown_5y)}`
                        : ''}
                    </p>
                  </div>
                  <div className={styles.metrics}>
                    <span className={styles.corpus}>₹5k/mo → {formatCompactInr(corpus)}</span>
                    <div className={styles.badges}>
                      {row.nifty50_sip_alpha_5y !== null && (
                        <span className={styles.alpha}>
                          vs Nifty {formatSignedPercent(row.nifty50_sip_alpha_5y)}
                        </span>
                      )}
                      <span className={`${styles.xirr} ${positive ? styles.xirrGain : styles.xirrLoss}`}>
                        {formatSignedPercent(xirr)} XIRR
                      </span>
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      <p className={styles.footnote}>
        Past XIRR is computed on split-adjusted historical prices and does not guarantee future returns.
      </p>
    </section>
  );
}
