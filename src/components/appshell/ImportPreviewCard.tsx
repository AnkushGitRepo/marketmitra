'use client';

import { useEffect, useState } from 'react';
import type { SearchResultOut } from '@/lib/dashboard/fundamentalsApi';
import { useSymbolSearch } from '@/lib/dashboard/useSymbolSearch';
import { SearchResultsDropdown } from '@/components/dashboard-charts/SearchResultsDropdown';
import type { SkippedRow } from '@/lib/portfolio-import/extractStructured';
import type { ConfirmedChange, ProposedChange } from '@/lib/portfolio-import/types';
import { resolveChange, savedBySymbol, type HeldPosition } from '@/lib/portfolio-import/resolve';
import { LotsStaleNote } from '@/components/portfolio/LotsStaleNote';
import styles from './ImportPreviewCard.module.css';

// The mandatory preview-and-confirm step for Mitra file-based portfolio
// import (ADR 0022, part D). Nothing has been written yet when this
// renders — `changes` came straight back from POST
// /api/portfolio-import/extract. The only way anything reaches the
// portfolio is the explicit "Add N holdings" click below, which POSTs to
// /api/portfolio-import/confirm. Closing the chat before that click is
// safe by construction: this component (and the diff it holds) simply
// unmounts, nothing was ever persisted server-side.

interface RowState {
  included: boolean;
  resolvedSymbol: string | null;
  resolvedName: string | null;
  searching: boolean;
}

function initialRowState(change: ProposedChange): RowState {
  return {
    included: change.matchStatus === 'matched',
    resolvedSymbol: change.matchedSymbol,
    resolvedName: change.matchedName,
    searching: false,
  };
}

interface ImportPreviewCardProps {
  changes: ProposedChange[];
  /** What the extract step could not do, such as a document too long to read whole. */
  warnings?: readonly string[];
  /** Rows of the file that are not among the changes, and why. */
  skippedRows?: readonly SkippedRow[];
  onDone: () => void;
}

export function ImportPreviewCard({ changes, warnings = [], skippedRows = [], onDone }: ImportPreviewCardProps) {
  const [rows, setRows] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(changes.map((c) => [c.tempId, initialRowState(c)]))
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addedCount, setAddedCount] = useState<number | null>(null);
  const [failedSymbols, setFailedSymbols] = useState<readonly string[]>([]);
  const [lotsStaleSymbols, setLotsStaleSymbols] = useState<readonly string[]>([]);

  // Needed to say whether a hand-picked stock is new or replaces a holding.
  const [holdings, setHoldings] = useState<HeldPosition[] | null>(null);
  const [holdingsFailed, setHoldingsFailed] = useState(false);
  useEffect(() => {
    let active = true;
    fetch('/api/holdings')
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok || !Array.isArray(body?.data)) throw new Error('holdings unavailable');
        if (active) setHoldings(body.data);
      })
      .catch(() => {
        if (active) setHoldingsFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const toggleIncluded = (tempId: string) =>
    setRows((r) => ({ ...r, [tempId]: { ...r[tempId], included: !r[tempId].included } }));

  const resolveRow = (tempId: string, picked: SearchResultOut) =>
    setRows((r) => ({
      ...r,
      [tempId]: {
        ...r[tempId],
        resolvedSymbol: picked.symbol,
        resolvedName: picked.name,
        included: true,
        searching: false,
      },
    }));

  const toggleSearch = (tempId: string) =>
    setRows((r) => ({ ...r, [tempId]: { ...r[tempId], searching: !r[tempId].searching } }));

  const included = changes.filter((c) => rows[c.tempId]?.included && rows[c.tempId]?.resolvedSymbol);
  const resolved = included.map((c) => resolveChange(c, rows[c.tempId].resolvedSymbol, holdings));
  const includedChanges = resolved.filter((c): c is ProposedChange => c !== null);
  // Nothing is added while a picked row might replace a holding without saying so.
  const unchecked = includedChanges.length < included.length;

  // Rows for one stock are saved as one holding, so they are shown and counted that way.
  const saved = savedBySymbol(included.map((c) => ({ symbol: rows[c.tempId].resolvedSymbol as string, after: c.after })));

  const confirm = async () => {
    if (includedChanges.length === 0 || unchecked) return;
    const approved: ConfirmedChange[] = includedChanges.map((c) => ({
      matchedSymbol: rows[c.tempId].resolvedSymbol as string,
      action: c.action,
      existingHoldingId: c.existingHoldingId,
      after: c.after,
    }));

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/portfolio-import/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes: approved }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error ?? body?.message ?? 'Could not add those holdings. Try again.');
        return;
      }
      setFailedSymbols(Array.isArray(body?.data?.failedSymbols) ? body.data.failedSymbols : []);
      setLotsStaleSymbols(Array.isArray(body?.data?.lotsStaleSymbols) ? body.data.lotsStaleSymbols : []);
      setAddedCount(body?.data?.succeeded ?? approved.length);
    } catch {
      setError('Could not add those holdings. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (addedCount !== null) {
    return (
      <div className={styles.card}>
        <p className={styles.doneText}>
          Added {addedCount} holding{addedCount === 1 ? '' : 's'} to your portfolio.
        </p>
        {failedSymbols.length > 0 ? (
          <p className={styles.formError} role="alert">
            Could not save {failedSymbols.join(', ')}. Add {failedSymbols.length === 1 ? 'it' : 'them'} from the Portfolio page.
          </p>
        ) : null}
        {lotsStaleSymbols.length > 0 ? <LotsStaleNote symbols={lotsStaleSymbols} /> : null}
        <button type="button" className={styles.btnPrimary} onClick={onDone}>
          Done
        </button>
      </div>
    );
  }

  return (
    <div className={styles.card}>
      <p className={styles.title}>
        Found {changes.length} holding{changes.length === 1 ? '' : 's'} — review before adding
      </p>

      {warnings.map((warning) => (
        <p key={warning} className={styles.warning} role="status">
          {warning}
        </p>
      ))}

      {skippedRows.length > 0 && (
        <div className={styles.skipped}>
          <p className={styles.skippedTitle}>
            {skippedRows.length} row{skippedRows.length === 1 ? ' of your file was' : 's of your file were'} left out
          </p>
          <ul className={styles.skippedList} tabIndex={0} aria-label="Rows left out">
            {skippedRows.map((s) => (
              <li key={s.row}>
                Row {s.row}: {s.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.rows}>
        {changes.map((original) => {
          const row = rows[original.tempId];
          const checked = resolveChange(original, row.resolvedSymbol, holdings);
          const change = checked ?? original;
          const combined = row.included && row.resolvedSymbol ? saved.get(row.resolvedSymbol) : undefined;
          const together = combined && combined.rows > 1 ? combined : null;
          const after = together?.after ?? change.after;
          const amounts = `${after.quantity} @ ₹${Number(after.avgPrice.toFixed(2))}`;
          const label = row.resolvedName ?? change.extracted.rawName ?? change.extracted.rawSymbol ?? 'Unknown';
          return (
            <div key={change.tempId} className={styles.row}>
              <label className={styles.rowMain}>
                <input
                  type="checkbox"
                  checked={row.included}
                  disabled={!row.resolvedSymbol}
                  onChange={() => toggleIncluded(change.tempId)}
                />
                <span className={styles.rowText}>
                  <span className={styles.rowName}>{label}</span>
                  <span className={styles.rowNums}>
                    {change.action === 'update' && change.before
                      ? `${change.before.quantity} @ ₹${change.before.avgPrice} → ${amounts}`
                      : amounts}
                    {together && ` (${together.rows} rows for ${row.resolvedSymbol} saved as one holding; this row: ${change.after.quantity} @ ₹${change.after.avgPrice})`}
                  </span>
                </span>
                {checked && (
                  <span className={change.action === 'update' ? styles.tagUpdate : styles.tagNew}>
                    {change.action === 'update' ? 'Update' : 'New'}
                  </span>
                )}
              </label>

              {!row.resolvedSymbol && (
                <div className={styles.resolve}>
                  {change.matchStatus === 'unavailable' && (
                    <p className={styles.formError} role="status">
                      Could not check this stock because search is unavailable. Search for it below, or import the file again later.
                    </p>
                  )}
                  {change.candidates.length > 0 && !row.searching && (
                    <div className={styles.candidatePills}>
                      {change.candidates.map((candidate) => (
                        <button
                          key={candidate.symbol}
                          type="button"
                          className={styles.candidatePill}
                          onClick={() => resolveRow(change.tempId, candidate)}
                          title={candidate.name}
                        >
                          {candidate.symbol}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={styles.searchToggle}
                        onClick={() => toggleSearch(change.tempId)}
                      >
                        Search…
                      </button>
                    </div>
                  )}
                  {(change.candidates.length === 0 || row.searching) && (
                    <RowSearch onResolve={(picked) => resolveRow(change.tempId, picked)} />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {error && <p className={styles.formError}>{error}</p>}
      {unchecked && holdingsFailed && (
        <p className={styles.formError} role="alert">
          Could not check your current holdings, so the stocks you picked cannot be added. Close this and import again.
        </p>
      )}

      <div className={styles.actions}>
        <button type="button" className={styles.btnSecondary} onClick={onDone} disabled={submitting}>
          Cancel
        </button>
        <button
          type="button"
          className={styles.btnPrimary}
          onClick={confirm}
          disabled={submitting || unchecked || included.length === 0}
        >
          {submitting ? 'Adding…' : `Add ${saved.size} holding${saved.size === 1 ? '' : 's'}`}
        </button>
      </div>
    </div>
  );
}

function RowSearch({ onResolve }: { onResolve: (result: SearchResultOut) => void }) {
  const { query, setQuery, results, loading, unavailable } = useSymbolSearch();
  const companyResults = results.filter((r) => r.type === 'company');
  return (
    <div className={styles.searchWrap}>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search for the right stock…"
        className={styles.searchInput}
      />
      {query.trim().length > 0 && (
        <SearchResultsDropdown results={companyResults} loading={loading} unavailable={unavailable} onSelect={onResolve} />
      )}
    </div>
  );
}
