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
import { CompanyLogo } from './CompanyLogo';
import styles from './HistoricalStockSipCard.module.css';

type CardTenure = '3Y' | '5Y' | '10Y';
const CARD_TENURES: readonly CardTenure[] = ['3Y', '5Y', '10Y'];

interface HistoricalStockSipCardProps {
  readonly initialRows: StockSipRow[];
  readonly sectors: readonly string[];
}

/** Compact `/dashboard` bento card: top 5 historical whole-share Stock SIP performers by XIRR. */
export function HistoricalStockSipCard({ initialRows, sectors }: HistoricalStockSipCardProps) {
  const [tenure, setTenure] = useState<CardTenure>('5Y');
  const [sector, setSector] = useState<string>('');
  const [fetchedRows, setFetchedRows] = useState<StockSipRow[]>(initialRows);
  const [loading, setLoading] = useState<boolean>(false);

  const isDefaultView = tenure === '5Y' && sector === '' && initialRows.length > 0;
  const rows = isDefaultView ? initialRows : fetchedRows;
  const abortRef = useRef<AbortController | null>(null);

  const loadLeaderboard = (nextTenure: CardTenure, nextSector: string) => {
    abortRef.current?.abort();
    if (nextTenure === '5Y' && nextSector === '' && initialRows.length > 0) {
      setLoading(false);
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

    setLoading(true);
    fetch(`/api/screener/sip?${qs.toString()}`, { signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const json = (await res.json()) as { success?: boolean; data?: { rows?: StockSipRow[] } };
        if (json.success && Array.isArray(json.data?.rows)) {
          setFetchedRows(json.data.rows);
        }
      })
      .catch((err: unknown) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
      })
      .finally(() => {
        if (abortRef.current === ctrl) setLoading(false);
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
            className={styles.select}
            value={sector}
            onChange={(e) => {
              const nextSector = e.target.value;
              setSector(nextSector);
              loadLeaderboard(tenure, nextSector);
            }}
            aria-label="Sector filter"
          >
            <option value="">All sectors</option>
            {sectors.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>

      {rows.length === 0 ? (
        <p className={styles.empty}>
          Precomputed historical Stock SIP figures will appear here after the post-close batch sync runs.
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
