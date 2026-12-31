'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { DESK_FILTERS, deskTone, filterAnalysts, filterCounts, sortRoster, summarizeDesk, tomorrowCount, type DeskData, type DeskFilter } from '@/lib/analysts/desk';
import { ActivityList } from './ActivityList';
import { buildActivity } from '@/lib/analysts/activity';
import { deskKeyNotice, type AlertChecks } from '@/lib/analysts/keyNote';
import { AnalystCard } from './AnalystCard';
import { AnalystDrawer, type DrawerPanel } from './AnalystDrawer';
import { MorningBrief } from './MorningBrief';
import { SymbolCombobox } from '@/components/research/SymbolCombobox';
import { DeskHeader } from './DeskHeader';
import { QuietTable } from './QuietTable';
import styles from './AnalystDesk.module.css';

const FILTER_LABEL: Record<DeskFilter, string> = { all: 'All', attention: 'Needs attention', catalyst: 'Catalysts', quiet: 'Quiet', problem: 'Needs a fix', waiting: 'Building' };
/** Always shown, even at zero, so the user sees that nothing needs attention; the rest appear only when there is something in them. */
const ALWAYS_SHOWN: readonly DeskFilter[] = ['all', 'attention', 'catalyst', 'quiet'];
const REFRESH_MS = 20_000;
const WARM_MS = 3 * 60 * 1000;

async function errorOf(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? fallback;
}

/** The analyst roster: one analyst per holding, kept up to date in the background with the user's own AI key. */
export function AnalystDesk({ initial, hosted, alerts }: { readonly initial: DeskData; readonly hosted: boolean; readonly alerts: AlertChecks }) {
  // A self-host has no scheduler to wait for, so the page refreshes while dossiers are due.
  const refreshWhileDue = !hosted;
  const router = useRouter();
  const [auto, setAuto] = useState(initial.auto);
  const [symbol, setSymbol] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<DrawerPanel | null>(null);
  // Captured once so server and client render the same relative times.
  const [now] = useState(() => new Date());
  const [filter, setFilter] = useState<DeskFilter>('all');
  const [openedAt] = useState(() => Date.now());

  useEffect(() => {
    if (!refreshWhileDue) return;
    const initializing = initial.analysts.some((a) => a.status === 'initializing');
    const warming = Date.now() - openedAt < WARM_MS;
    if (!initializing && !warming) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      router.refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refreshWhileDue, router, initial, openedAt]);

  const act = async (key: string, run: () => Promise<Response>, failure: string) => {
    setBusy(key);
    setError(null);
    try {
      const res = await run();
      if (!res.ok) setError(await errorOf(res, failure));
      else router.refresh();
    } catch {
      setError('Could not reach the server. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const toggleAuto = async () => {
    const next = !auto;
    setAuto(next);
    setError(null);
    try {
      const res = await fetch('/api/settings/preferences', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agents: { auto: next } }) });
      if (!res.ok) throw new Error();
      router.refresh();
    } catch {
      setAuto(!next);
      setError('Could not save that setting.');
    }
  };

  // A pick from the suggestions deploys that company at once; Enter or the button deploys what is typed.
  const deploy = (chosen?: string) =>
    act('deploy', () => fetch('/api/analysts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol: chosen ?? symbol }) }), 'Could not deploy the analyst.').then(() => setSymbol(''));

  const setStatus = (s: string, status: 'active' | 'paused') =>
    act(`status-${s}`, () => fetch(`/api/analysts/${s}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }), 'Could not update the analyst.');

  // Builds the dossier now instead of waiting for the sweep; one model call, so it can take up to a minute.
  const analyze = (s: string) => act(`analyze-${s}`, () => fetch(`/api/analysts/${s}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'analyze' }) }), 'Could not build the dossier.');

  // Re-queues every stalled analyst; the sweep rebuilds them one at a time, so this is instant.
  const retryAll = async () => {
    setBusy('retry-all');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/analysts/retry', { method: 'POST' });
      const json = (await res.json().catch(() => null)) as { data?: { requeued?: number }; error?: string } | null;
      if (!res.ok) setError(json?.error ?? 'Could not re-queue the stalled analysts.');
      else {
        const n = json?.data?.requeued ?? 0;
        setNotice(n === 0 ? 'No stalled analysts to retry.' : `${n} ${n === 1 ? 'analyst' : 'analysts'} re-queued. The next sweep rebuilds them one at a time.`);
        router.refresh();
      }
    } catch {
      setError('Could not reach the server. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const remove = (s: string) => act(`rm-${s}`, () => fetch(`/api/analysts/${s}`, { method: 'DELETE' }), 'Could not remove the analyst.');

  const keyNotice = deskKeyNotice(initial.analysts, initial.hasAiKey, alerts, auto);
  const canBrief = initial.hasAiKey !== false || initial.analysts.some((a) => a.hasDossier);
  const summary = summarizeDesk(initial.analysts, now);
  const counts = filterCounts(initial.analysts, now);
  const visible = sortRoster(filterAnalysts(initial.analysts, filter, now), now);
  // Quiet holdings are a one-row table; everything else is a full card.
  const quiet = visible.filter((a) => deskTone(a, now) === 'quiet');
  const cards = visible.filter((a) => deskTone(a, now) !== 'quiet');
  const activityCount = buildActivity(initial.analysts, now, initial.activity).length;
  const dateLabel = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

  return (
    <section className={styles.desk} aria-label="Analyst desk">
      {keyNotice && (
        <p className={styles.notice} role="status">
          {keyNotice}{' '}
          <Link href="/settings?tab=ai" className={styles.noticeLink}>
            Add an AI key in Settings
          </Link>
        </p>
      )}

      <DeskHeader
        hasAiKey={initial.hasAiKey}
        canBrief={canBrief}
        summary={summary}
        dateLabel={dateLabel}
        usage={initial.usage}
        auto={auto}
        waitingTomorrow={tomorrowCount(initial.analysts, initial.usage, auto)}
        retrying={busy === 'retry-all'}
        onToggleAuto={() => void toggleAuto()}
        onRetryAll={() => void retryAll()}
        onChat={() => setPanel({ kind: 'chat', symbol: null })}
        onOpenMemo={() => setPanel({ kind: 'brief' })}
      >
        {canBrief && initial.analysts.length > 0 && <MorningBrief embedded onAsk={(sym, prompt) => setPanel({ kind: 'chat', symbol: sym, prompt })} onDossier={(sym) => setPanel({ kind: 'dossier', symbol: sym })} onDiscuss={() => setPanel({ kind: 'chat', symbol: null })} />}
      </DeskHeader>

      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {initial.analysts.length === 0 ? (
        <>
          <p className={styles.empty}>No analysts yet. Add a holding on the Portfolio page and its analyst appears here, or watch any other stock.</p>
          <WatchStock symbol={symbol} busy={busy === 'deploy'} onChange={setSymbol} onDeploy={(chosen) => void deploy(chosen)} />
        </>
      ) : (
        <>
          <div className={styles.toolbar}>
            <div className={styles.filters} role="group" aria-label="Filter analysts">
              {DESK_FILTERS.filter((f) => ALWAYS_SHOWN.includes(f) || counts[f] > 0 || filter === f).map((f) => (
                <button key={f} type="button" className={styles.chip} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {f === 'waiting' && initial.hasAiKey === false ? 'Not watched' : FILTER_LABEL[f]} <span className={styles.chipCount}>{counts[f]}</span>
                </button>
              ))}
            </div>
            <div className={styles.toolbarRight}>
              <WatchStock symbol={symbol} busy={busy === 'deploy'} onChange={setSymbol} onDeploy={(chosen) => void deploy(chosen)} />
              <button type="button" className={styles.chip} onClick={() => setPanel({ kind: 'activity' })}>
                Activity <span className={styles.chipCount}>{activityCount}</span>
              </button>
            </div>
          </div>
          {visible.length === 0 ? (
            <p className={styles.empty}>No analysts match this filter.</p>
          ) : (
            <>
              {cards.length > 0 && (
                <ul className={styles.roster}>
                  {cards.map((a) => (
                    <AnalystCard key={a.symbol} analyst={a} all={initial.analysts} usage={initial.usage} now={now} busy={busy} auto={auto} onRead={(sym) => setPanel({ kind: 'dossier', symbol: sym })} onChat={(sym) => setPanel({ kind: 'chat', symbol: sym })} onAnalyze={(sym) => void analyze(sym)} onSetStatus={(s, st) => void setStatus(s, st)} onRemove={(s) => void remove(s)} />
                  ))}
                </ul>
              )}
              <QuietTable analysts={quiet} now={now} busy={busy} onRead={(sym) => setPanel({ kind: 'dossier', symbol: sym })} onChat={(sym) => setPanel({ kind: 'chat', symbol: sym })} onSetStatus={(s, st) => void setStatus(s, st)} onRemove={(s) => void remove(s)} />
            </>
          )}
        </>
      )}

      <AnalystDrawer panel={panel} onChange={setPanel} onClose={() => setPanel(null)} activity={<ActivityList roster={initial.analysts} now={now} stored={initial.activity} />} />
    </section>
  );
}

interface WatchStockProps {
  readonly symbol: string;
  readonly busy: boolean;
  readonly onChange: (s: string) => void;
  readonly onDeploy: (chosen?: string) => void;
}

/** "+ Watch stock": a small popover with the symbol box, instead of a full-width bar. */
function WatchStock({ symbol, busy, onChange, onDeploy }: WatchStockProps) {
  return (
    <details className={styles.watch}>
      <summary className={styles.chip}>+ Watch stock</summary>
      <div className={styles.watchPanel}>
        <SymbolCombobox id="watch-symbol" value={symbol} onChange={(v) => onChange(v.toUpperCase())} onSubmit={() => onDeploy()} onPick={(o) => onDeploy(o.symbol)} placeholder="Search a company or symbol, e.g. rel" label="Symbol to watch" />
        <button type="button" className={styles.btn} disabled={busy || symbol.trim() === ''} onClick={() => onDeploy()}>
          Deploy watcher
        </button>
      </div>
    </details>
  );
}
