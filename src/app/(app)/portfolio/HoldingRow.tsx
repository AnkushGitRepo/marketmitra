'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { LiveStatus } from '@/components/common/LiveStatus';
import { LotsStaleNote } from '@/components/portfolio/LotsStaleNote';
import { lotsStaleMessage } from '@/lib/tax/lots';
import { formatInr } from '@/lib/dashboard/format';
import type { EnrichedHolding } from '@/lib/dashboard/enrichedHoldings';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { RowActions } from '@/components/portfolio/RowActions';
import { CompanyLogo } from '@/components/dashboard-charts/CompanyLogo';
import { peakLabel } from '@/lib/portfolio/peak';
import type { PeakSincePurchase } from '@/lib/portfolio/peak';
import { BADGE_LABEL, yearRange } from '@/lib/portfolio/yearRange';
import { MAX_REASON } from '@/lib/tradeJournal/snapshot';
import { stockHref } from '@/lib/stock/href';
import styles from './page.module.css';
import { holdingCost, holdingValue } from '@/lib/portfolio/valuation';

interface HoldingRowProps {
  holding: EnrichedHolding;
  totalValue: number;
  masked: boolean;
  /** Highest close since the purchase date, when there is one. */
  peak: PeakSincePurchase | null;
  /** Opens the holding's detail drawer. */
  onOpen: () => void;
}

export function HoldingRow({ holding, totalValue, masked, peak, onOpen }: HoldingRowProps) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [quantity, setQuantity] = useState(String(holding.quantity));
  const [avgPrice, setAvgPrice] = useState(String(holding.avgPrice));
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removeReason, setRemoveReason] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [lotsStale, setLotsStale] = useState(false);

  const value = holdingValue(holding);
  const cost = holdingCost(holding);
  const pl = value !== null ? value - cost : null;
  const plPct = pl !== null && cost ? (pl / cost) * 100 : null;
  const range = yearRange(holding.ltp, holding.week52Low, holding.week52High);
  const alloc = value !== null && totalValue ? (value / totalValue) * 100 : 0;

  // Blank or unusable means "not given": the price is optional.
  const soldAt = Number(salePrice) > 0 ? { salePrice: Number(salePrice) } : {};
  const selling = Number(quantity) > 0 && Number(quantity) < holding.quantity;

  const failedMessage = async (res: Response, fallback: string): Promise<string> => {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return body?.error ?? fallback;
  };

  const save = async () => {
    if (!(Number(quantity) > 0) || !(Number(avgPrice) > 0)) {
      setError('Quantity and average price must be more than zero.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/holdings/${holding.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity: Number(quantity), avgPrice: Number(avgPrice), ...(selling ? soldAt : {}) }),
      });
      if (!res.ok) {
        setError(await failedMessage(res, 'Could not save the change. Try again.'));
        return;
      }
      const saved = (await res.json().catch(() => null)) as { data?: { lotsStale?: boolean } } | null;
      setLotsStale(saved?.data?.lotsStale === true);
      router.refresh();
      setEditing(false);
      setSalePrice('');
    } catch {
      setError('Could not save the change. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      // Both are optional; they are saved on the decision journal entry for this sale.
      const reason = removeReason.trim();
      const body = { ...(reason ? { reason } : {}), ...soldAt };
      const res = await fetch(`/api/holdings/${holding.id}`, {
        method: 'DELETE',
        ...(Object.keys(body).length > 0 ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      if (!res.ok) {
        setError(await failedMessage(res, 'Could not remove the holding. Try again.'));
        return;
      }
      router.refresh();
      setRemoveReason('');
      setSalePrice('');
    } catch {
      setError('Could not remove the holding. Check your connection and try again.');
    } finally {
      setBusy(false);
      setConfirmRemove(false);
    }
  };

  return (
    <>
      <tr
        className={`${styles.row} ${editing ? styles.rowEditing : styles.rowOpenable}`}
        tabIndex={editing ? undefined : 0}
        aria-label={editing ? undefined : `${holding.name}: open details`}
        onClick={(e) => {
          // Links, buttons and fields inside the row keep their own behaviour.
          if (!editing && !(e.target as HTMLElement).closest('a, button, input, select, textarea')) onOpen();
        }}
        onKeyDown={(e) => {
          if (!editing && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onOpen();
          }
        }}
      >
        <td className={`${styles.td} ${styles.tdCompany}`}>
          <div className={styles.companyCell}>
            <div className={styles.avatar}>
              <CompanyLogo symbol={holding.symbol} size={20} />
            </div>
            <div className={styles.companyInfo}>
              <p className={styles.companyName}>
                <Link href={stockHref(holding.symbol)} className={styles.companyLink}>
                  {holding.name}
                </Link>
              </p>
              <p className={styles.companyMeta}>
                {holding.symbol}
                {holding.sector ? ` · ${holding.sector}` : ''}
              </p>
              {peak ? <p className={styles.peakLine}>{peakLabel(peak, (v) => formatInr(v, 0, masked))}</p> : null}
              {range?.badge ? <span className={`${styles.rangeBadge} ${range.badge === 'near-low' ? styles.rangeLow : styles.rangeHigh}`}>{BADGE_LABEL[range.badge]}</span> : null}
            </div>
          </div>
        </td>
        {editing ? (
          <>
            <td className={`${styles.td} ${styles.tdEditField} ${styles.tdEditQty}`} data-label="Qty">
              <input
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                aria-label={`Quantity of ${holding.symbol}`}
                aria-invalid={error !== null && !(Number(quantity) > 0)}
                type="number"
                className={styles.inlineInput}
              />
              {selling ? (
                <label className={styles.soldAt}>
                  Sold at ₹ (optional)
                  <input value={salePrice} onChange={(e) => setSalePrice(e.target.value)} type="number" min="0" step="any" className={styles.inlineInput} />
                </label>
              ) : null}
            </td>
            <td className={`${styles.td} ${styles.tdEditField} ${styles.tdEditAvg}`} data-label="Avg. price">
              <input
                value={avgPrice}
                onChange={(e) => setAvgPrice(e.target.value)}
                aria-label={`Average price of ${holding.symbol}`}
                aria-invalid={error !== null && !(Number(avgPrice) > 0)}
                type="number"
                className={styles.inlineInput}
              />
            </td>
            <td className={`${styles.td} ${styles.tdRight} ${styles.tdMetric}`} data-label="LTP">{holding.ltp !== null ? formatInr(holding.ltp, 2, masked) : '—'}</td>
            <td className={`${styles.td} ${styles.tdEditActions}`} colSpan={2}>
              <button type="button" onClick={save} disabled={busy} className={styles.linkButton}>
                Save
              </button>{' '}
              <button type="button" onClick={() => { setEditing(false); setError(null); }} className={styles.linkButton}>
                Cancel
              </button>
              {error ? <p role="alert" className={styles.rowError}>Error: {error}</p> : null}
            </td>
          </>
        ) : (
          <>
            <td className={`${styles.td} ${styles.tdRight} ${styles.tdQty}`} data-label="Qty">{holding.quantity}</td>
            <td className={`${styles.td} ${styles.tdRight} ${styles.tdMuted} ${styles.tdAvg}`} data-label="Avg. price">{formatInr(holding.avgPrice, 2, masked)}</td>
            <td className={`${styles.td} ${styles.tdRight} ${styles.tdLtp}`} data-label="LTP">
              {holding.ltp !== null ? formatInr(holding.ltp, 2, masked) : '—'}
              {range ? (
                <div
                  className={styles.rangeTrack}
                  role="img"
                  aria-label={`52-week range: ${formatInr(holding.week52Low ?? 0, 0, masked)} to ${formatInr(holding.week52High ?? 0, 0, masked)}, price at ${Math.round(range.position * 100)}% of the range`}
                  title={`52W ${formatInr(holding.week52Low ?? 0, 0, masked)} – ${formatInr(holding.week52High ?? 0, 0, masked)}`}
                >
                  <span className={styles.rangeDot} style={{ left: `${range.position * 100}%` }} />
                </div>
              ) : null}
            </td>
            <td className={`${styles.td} ${styles.tdRight} ${styles.tdValue}`} data-label="Value / P&L">
              {value !== null ? (
                <>
                  <p className={styles.valueP}>{formatInr(value, 0, masked)}</p>
                  <span className={`${styles.plPill} ${(pl ?? 0) >= 0 ? styles.plGain : styles.plLoss}`}>
                    <span aria-hidden="true">{(pl ?? 0) >= 0 ? '▲' : '▼'}</span> {(pl ?? 0) >= 0 ? '+' : '-'}
                    {Math.abs(plPct ?? 0).toFixed(1)}% · {(pl ?? 0) >= 0 ? '+' : '-'}
                    {formatInr(Math.abs(pl ?? 0), 0, masked)}
                  </span>
                </>
              ) : (
                <p className={styles.valueP}>Price unavailable</p>
              )}
            </td>
            <td className={`${styles.td} ${styles.tdAlloc}`} data-label="Allocation">
              <div className={styles.allocCell}>
                <div className={styles.allocBarTrack}>
                  <div className={styles.allocBarFill} style={{ width: `${Math.min(100, (alloc / 20) * 100)}%` }} />
                </div>
                <span className={styles.allocLabel}>{alloc.toFixed(1)}%</span>
              </div>
            </td>
          </>
        )}
        <td className={`${styles.td} ${styles.tdActions}`}>
          {!editing && (
            <RowActions label={holding.symbol} busy={busy} onEdit={() => setEditing(true)} onRemove={() => setConfirmRemove(true)} />
          )}
          {!editing && error ? <p role="alert" className={styles.rowError}>Error: {error}</p> : null}
          <LiveStatus>{lotsStale ? lotsStaleMessage([holding.symbol]) : null}</LiveStatus>
          <ConfirmDialog
            open={confirmRemove}
            title={`Remove ${holding.symbol}?`}
            message="The holding is removed from your portfolio. Your decision journal keeps its history."
            confirmLabel="Remove holding"
            busyLabel="Removing…"
            busy={busy}
            onConfirm={remove}
            onCancel={() => { setConfirmRemove(false); setRemoveReason(''); setSalePrice(''); }}
          >
            <label className={styles.reasonField}>
              <span>Price you sold at, ₹ per share (optional)</span>
              <input value={salePrice} onChange={(e) => setSalePrice(e.target.value)} type="number" min="0" step="any" />
            </label>
            <label className={styles.reasonField}>
              <span>Why are you selling? (optional)</span>
              <textarea value={removeReason} rows={2} maxLength={MAX_REASON} onChange={(e) => setRemoveReason(e.target.value)} />
            </label>
          </ConfirmDialog>
        </td>
      </tr>
      {lotsStale ? (
        <tr>
          <td className={styles.td} colSpan={7}>
            <LotsStaleNote symbols={[holding.symbol]} />
          </td>
        </tr>
      ) : null}
    </>
  );
}
