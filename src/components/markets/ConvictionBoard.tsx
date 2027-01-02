'use client';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { LiveStatus } from '@/components/common/LiveStatus';
import { useState } from 'react';
import Link from 'next/link';
import { savingStatus } from '@/lib/ui/savingStatus';
import { usePendingRefresh } from '@/lib/ui/usePendingRefresh';
import { buildBoard, describeValuation, entryKey, removalMessage, type BoardRow, type ConvictionEntry, type TargetState, type ValuationState } from '@/lib/conviction/board';
import { CONVICTION_TAGS, MAX_WAIT_FOR, type ConvictionTag, type TargetDirection } from '@/lib/conviction/schema';
import { formatInr } from '@/lib/dashboard/format';
import styles from './ConvictionBoard.module.css';

interface ConvictionBoardProps {
  readonly entries: readonly ConvictionEntry[];
  /** symbol -> last price. A symbol missing here shows "no price" rather than a guess. */
  readonly prices: Readonly<Record<string, number | undefined>>;
  /** symbol -> trailing P/E, for the entries with a P/E level. */
  readonly pes: Readonly<Record<string, number | undefined>>;
  /** entry key -> the date of a fund's NAV. */
  readonly navDates: Readonly<Record<string, string | null>>;
  /** entry key -> the status line of an IPO on the board. */
  readonly ipoLines: Readonly<Record<string, string>>;
  /** The user's notes, offered as the linked thesis. */
  readonly notes: readonly { id: string; title: string }[];
  /** Symbols from the user's watchlists and holdings, offered when adding. */
  readonly suggestions: readonly string[];
}

const TAG_LABEL: Record<ConvictionTag, string> = { high: 'High', tracking: 'Tracking', wait: 'Waiting' };

const STATE_LABEL: Record<TargetState, string> = {
  reached: 'Target reached',
  near: 'Near target',
  waiting: 'Waiting',
  no_price: 'No price',
  no_target: 'No target',
};

async function save(body: Record<string, unknown>): Promise<string | null> {
  try {
    const res = await fetch('/api/conviction', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) return null;
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    return data?.error ?? 'Could not save this entry.';
  } catch {
    return 'Could not reach the server. Try again.';
  }
}

function targetText(row: BoardRow): string {
  if (row.targetPrice === null) return '—';
  const side = row.targetDirection === 'at_or_below' ? '≤' : '≥';
  return `${side} ${formatInr(row.targetPrice)}`;
}

const VALUATION_LABEL: Record<ValuationState, string> = { reached: 'level reached', waiting: 'waiting', no_pe: 'no P/E available' };

function valuationText(row: BoardRow, pe: number | undefined): string | null {
  const state = describeValuation(pe, row.maxPe);
  if (state === null) return null;
  return `P/E ≤ ${row.maxPe} · ${pe === undefined ? '' : `now ${pe.toFixed(1)}, `}${VALUATION_LABEL[state]}`;
}

function rowHref(row: BoardRow): string {
  if (row.kind === 'fund') return `/funds/${row.symbol}`;
  if (row.kind === 'ipo') return '/ipos';
  return `/stock/${encodeURIComponent(row.symbol)}`;
}

function distanceText(row: BoardRow): string {
  if (row.state === 'reached') return 'At or past target';
  if (row.distancePct === null) return '—';
  return `${row.distancePct.toFixed(1)}% away`;
}

export function ConvictionBoard({ entries, prices, pes, navDates, ipoLines, notes, suggestions }: ConvictionBoardProps) {
  const { refreshing, refresh } = usePendingRefresh();
  const rows = buildBoard(entries, prices);
  const [symbol, setSymbol] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<BoardRow | null>(null);
  const [busy, setBusy] = useState(false);
  const { working, label: savingLabel } = savingStatus(busy, refreshing);
  const [error, setError] = useState<string | null>(null);

  const run = async (task: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    const problem = await task();
    setBusy(false);
    if (problem) setError(problem);
    else refresh();
    return problem === null;
  };

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    const clean = symbol.trim();
    if (!clean) return;
    if (await run(() => save({ symbol: clean }))) {
      setSymbol('');
      setEditing(clean.toUpperCase());
    }
  };

  const remove = (row: BoardRow) =>
    run(async () => {
      const query = row.kind === 'fund' || row.kind === 'ipo' ? `?kind=${row.kind}` : '';
      const res = await fetch(`/api/conviction/${encodeURIComponent(row.symbol)}${query}`, { method: 'DELETE' }).catch(() => null);
      return res?.ok ? null : 'Could not remove this entry.';
    });

  const noteTitle = (id: string | null) => notes.find((n) => n.id === id)?.title ?? null;

  return (
    <section className={styles.panel} aria-labelledby="conviction-title">
      <div className={styles.header}>
        <h2 id="conviction-title" className={styles.title}>Conviction board</h2>
        <p className={styles.hint}>Name a price, a P/E level and a note for each stock or fund. You get an alert when a level is reached. An IPO on the board alerts you on its next date.</p>
      </div>

      <form className={styles.addRow} onSubmit={add}>
        <input
          className={styles.input}
          list="conviction-suggestions"
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          placeholder="Symbol, e.g. TCS"
          maxLength={30}
          aria-label="Symbol to add"
        />
        <datalist id="conviction-suggestions">{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
        <button className={styles.primary} type="submit" disabled={working || !symbol.trim()}>Add</button>
      </form>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <LiveStatus className={styles.status}>{error ? null : savingLabel}</LiveStatus>

      {rows.length === 0 ? (
        <p className={styles.empty}>Nothing on the board yet. Add a stock you are researching.</p>
      ) : (
        <ul className={styles.list}>
          {rows.map((row) => (
            <li key={row.id} className={styles.item} data-state={row.state}>
              <div className={styles.line}>
                <Link href={rowHref(row)} className={styles.symbol}>
                  {row.kind === 'stock' || row.kind === undefined ? row.symbol : (row.name ?? row.symbol)}
                </Link>
                <span className={styles.tag} data-tag={row.tag}>
                  {TAG_LABEL[row.tag]}{row.tag === 'wait' && row.waitFor ? `: ${row.waitFor}` : ''}
                </span>
                <span className={styles.actions}>
                  <button type="button" className={styles.edit} aria-label={`${editing === entryKey(row) ? 'Close' : 'Edit'} ${row.name ?? row.symbol}`} aria-expanded={editing === entryKey(row)} onClick={() => setEditing(editing === entryKey(row) ? null : entryKey(row))}>
                    {editing === entryKey(row) ? 'Close' : 'Edit'}
                  </button>
                  <button type="button" className={styles.danger} aria-label={`Remove ${row.name ?? row.symbol}`} disabled={working} onClick={() => setRemoving(row)}>Remove</button>
                </span>
              </div>
              {row.kind === 'ipo' ? null : (
                <div className={styles.figures}>
                  <span className={styles.price}>{row.price === null ? '—' : formatInr(row.price)}</span>
                  <span className={styles.target}>{targetText(row)}</span>
                  <span className={styles.state} data-state={row.state}>{STATE_LABEL[row.state]} · {distanceText(row)}</span>
                </div>
              )}
              {row.kind === 'ipo' ? <p className={styles.note}>{ipoLines[entryKey(row)] ?? 'IPO'}</p> : null}
              {row.kind === 'fund' ? <p className={styles.note}>Mutual fund · {navDates[entryKey(row)] ? `NAV dated ${navDates[entryKey(row)]}` : 'NAV not available'}</p> : null}
              {row.maxPe !== null ? <p className={styles.note}>{valuationText(row, pes[row.symbol])}</p> : null}
              {row.noteId && noteTitle(row.noteId) ? (
                <p className={styles.note}>Thesis: <Link href={`/notes?note=${encodeURIComponent(row.noteId)}`}>{noteTitle(row.noteId)}</Link></p>
              ) : null}
              {editing === entryKey(row) ? (
                <EntryEditor row={row} notes={notes} busy={working} onSave={(body) => run(() => save({ kind: row.kind ?? 'stock', symbol: row.symbol, ...body })).then((ok) => ok && setEditing(null))} />
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.name ?? removing?.symbol ?? ''}?`}
        message={removing ? removalMessage(removing) : ''}
        confirmLabel="Remove"
        busyLabel="Removing…"
        busy={busy}
        onConfirm={() => {
          if (removing) void remove(removing).then(() => setRemoving(null));
        }}
        onCancel={() => setRemoving(null)}
      />
    </section>
  );
}

interface EntryEditorProps {
  readonly row: BoardRow;
  readonly notes: readonly { id: string; title: string }[];
  readonly busy: boolean;
  readonly onSave: (body: {
    tag: ConvictionTag;
    waitFor: string | null;
    targetPrice: number | null;
    targetDirection: TargetDirection;
    noteId: string | null;
    maxPe: number | null;
  }) => void;
}

function EntryEditor({ row, notes, busy, onSave }: EntryEditorProps) {
  const [tag, setTag] = useState<ConvictionTag>(row.tag);
  const [waitFor, setWaitFor] = useState(row.waitFor ?? '');
  const [target, setTarget] = useState(row.targetPrice === null ? '' : String(row.targetPrice));
  const [direction, setDirection] = useState<TargetDirection>(row.targetDirection);
  const [noteId, setNoteId] = useState(row.noteId ?? '');
  const [pe, setPe] = useState(row.maxPe === null ? '' : String(row.maxPe));

  const parsed = target.trim() === '' ? null : Number(target);
  const invalid = parsed !== null && !(Number.isFinite(parsed) && parsed > 0);
  const maxPe = pe.trim() === '' ? null : Number(pe);
  const invalidPe = maxPe !== null && !(maxPe > 0 && maxPe <= 1000);

  return (
    <form
      className={styles.editor}
      onSubmit={(e) => {
        e.preventDefault();
        if (invalid || invalidPe) return;
        onSave({ tag, waitFor: tag === 'wait' ? waitFor.trim() || null : null, targetPrice: parsed, targetDirection: direction, noteId: noteId || null, maxPe });
      }}
    >
      <label className={styles.field}>
        <span>Conviction</span>
        <select value={tag} onChange={(e) => setTag(e.target.value as ConvictionTag)}>
          {CONVICTION_TAGS.map((t) => <option key={t} value={t}>{TAG_LABEL[t]}</option>)}
        </select>
      </label>
      {tag === 'wait' ? (
        <label className={styles.field}>
          <span>Waiting for</span>
          <input value={waitFor} maxLength={MAX_WAIT_FOR} onChange={(e) => setWaitFor(e.target.value)} placeholder="e.g. Q3 results" />
        </label>
      ) : null}
      {row.kind === 'ipo' ? null : (
        <>
          <label className={styles.field}>
            <span>{row.kind === 'fund' ? 'Target NAV (₹)' : 'Target entry price (₹)'}</span>
            <input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="No target" aria-invalid={invalid} />
          </label>
          <label className={styles.field}>
            <span>{row.kind === 'fund' ? 'Alert when NAV is' : 'Alert when price is'}</span>
            <select value={direction} onChange={(e) => setDirection(e.target.value as TargetDirection)}>
              <option value="at_or_below">At or below the target</option>
              <option value="at_or_above">At or above the target</option>
            </select>
          </label>
        </>
      )}
      {row.kind === 'fund' || row.kind === 'ipo' ? null : (
        <label className={styles.field}>
          <span>Alert when P/E is at or below</span>
          <input inputMode="decimal" value={pe} onChange={(e) => setPe(e.target.value)} placeholder="No level" aria-invalid={invalidPe} />
        </label>
      )}
      <label className={styles.field}>
        <span>Thesis note</span>
        <select value={noteId} onChange={(e) => setNoteId(e.target.value)}>
          <option value="">None</option>
          {notes.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}
        </select>
      </label>
      <button className={styles.primary} type="submit" disabled={busy || invalid || invalidPe}>Save</button>
      {invalid ? <p className={styles.error}>Enter a price above zero, or leave it empty.</p> : null}
      {invalidPe ? <p className={styles.error}>Enter a P/E between 0 and 1000, or leave it empty.</p> : null}
    </form>
  );
}
