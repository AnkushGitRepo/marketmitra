'use client';

import { onRovingKeys } from '@/components/common/rovingKeys';
import { useEffect, useState } from 'react';
import { agoLabel, kindLabel, sourceHost, staleValuationNote } from '@/lib/analysts/format';
import { describeCriterion, type CriterionAction } from '@/lib/analysts/criteria';
import { classifyEntry } from '@/lib/analysts/dispatch';
import type { MemoryAction } from '@/lib/analysts/memory';
import type { AnalystMemory, Dossier, JournalEntry, ThesisCriterion } from '@/lib/analysts/types';
import { safeHref } from '@/lib/security/safeHref';
import { MemoryPanel } from './MemoryPanel';
import styles from './DossierReader.module.css';

interface AnalystDetail {
  symbol: string;
  status: string;
  statusNote: string | null;
  dossier: Dossier | null;
  criteria: ThesisCriterion[] | null;
  journal: JournalEntry[];
  memory?: AnalystMemory;
  breachEvidence?: Record<string, { summary: string; headlines: Array<{ title: string; source: string; url: string }> }>;
}

type Tab = 'thesis' | 'journal' | 'knows' | 'governance';
const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'thesis', label: 'Thesis & change' },
  { id: 'journal', label: 'Event timeline' },
  { id: 'knows', label: 'What it knows' },
  { id: 'governance', label: 'Governance' },
];
const RECENT_DAYS = 7;
const RECENT_MAX = 3;
const TAG: Record<ReturnType<typeof classifyEntry>, string> = { attention: 'Risk', catalyst: 'Catalyst', routine: 'Routine' };

type EvidenceData = NonNullable<AnalystDetail['breachEvidence']>[string];

/** The figure against its limit and, for negative headlines, the headlines behind a breach. */
function Evidence({ evidence }: { readonly evidence: EvidenceData | undefined }) {
  if (!evidence) return null;
  return (
    <div>
      <p className={styles.note}>{evidence.summary}</p>
      {evidence.headlines.length > 0 && (
        <ul className={styles.list}>
          {evidence.headlines.map((h) => (
            <li key={h.url} className={styles.entry}>
              <a className={styles.linkBtn} href={safeHref(h.url)} target="_blank" rel="noopener noreferrer">
                {h.title}
              </a>{' '}
              <span className={styles.when}>{h.source}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Load = { state: 'loading' } | { state: 'none' } | { state: 'error' } | { state: 'ready'; detail: AnalystDetail };

/** The analyst's living dossier and journal, read-only. Used by the roster modal and the stock page's Agent Journal tab. */
interface DossierReaderProps {
  readonly symbol: string;
  readonly tabbed?: boolean;
  /** The live trailing P/E as the page shows it (e.g. "70.7x"), so an older write-up is dated against it. */
  readonly livePeLabel?: string | null;
}

export function DossierReader({ symbol, tabbed = false, livePeLabel = null }: DossierReaderProps) {
  const [tab, setTab] = useState<Tab>('thesis');
  const [criteriaError, setCriteriaError] = useState<string | null>(null);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  // Captured once so server and client render the same relative times.
  const [now] = useState(() => new Date());

  useEffect(() => {
    let cancelled = false;
    // In a microtask, not synchronously in the effect body (same pattern as elsewhere in the app).
    void Promise.resolve()
      .then(() => fetch(`/api/analysts/${encodeURIComponent(symbol)}`, { cache: 'no-store' }))
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 404) return setLoad({ state: 'none' });
        const json = (await res.json()) as { success: boolean; data?: AnalystDetail };
        setLoad(res.ok && json.success && json.data ? { state: 'ready', detail: json.data } : { state: 'error' });
      })
      .catch(() => {
        if (!cancelled) setLoad({ state: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  if (load.state === 'loading') return <p className={styles.note}>Loading the dossier…</p>;
  if (load.state === 'none') return <p className={styles.note}>No analyst is assigned to {symbol} yet. Holdings get one automatically; use Deploy watcher on the Agents page for any other stock.</p>;
  if (load.state === 'error') return <p className={styles.note}>Could not load this analyst right now.</p>;

  const { dossier, journal, statusNote, criteria } = load.detail;
  const evidence = load.detail.breachEvidence;
  const breachedCriteria = (criteria ?? []).filter((c) => c.enabled && c.breached);

  // Switch a criterion on or off, or remove it; the server answers with the new list.
  const changeCriterion = (id: ThesisCriterion['id'], action: CriterionAction) => {
    setCriteriaError(null);
    void fetch(`/api/analysts/${encodeURIComponent(symbol)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ criterion: { id, action } }) })
      .then(async (res) => {
        const json = (await res.json()) as { success: boolean; data?: { criteria: ThesisCriterion[] } };
        if (!res.ok || !json.success || !json.data) throw new Error();
        const next = json.data.criteria;
        setLoad((cur) => (cur.state === 'ready' ? { state: 'ready', detail: { ...cur.detail, criteria: next } } : cur));
      })
      .catch(() => setCriteriaError('Could not update that criterion. Try again.'));
  };

  // Saves one edit to what the analyst remembers; the server answers with the new memory.
  const changeMemory = (action: MemoryAction) => {
    setMemoryError(null);
    void fetch(`/api/analysts/${encodeURIComponent(symbol)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ memory: action }) })
      .then(async (res) => {
        const json = (await res.json()) as { success: boolean; data?: { memory: AnalystMemory } };
        if (!res.ok || !json.success || !json.data) throw new Error();
        const next = json.data.memory;
        setLoad((cur) => (cur.state === 'ready' ? { state: 'ready', detail: { ...cur.detail, memory: next } } : cur));
      })
      .catch(() => setMemoryError('Could not save that change. Try again.'));
  };

  const criteriaSection = dossier && (
    <section>
      <h3 className={styles.h}>Thesis criteria</h3>
      {criteria === null ? (
        <p className={styles.note}>Criteria are set at the analyst’s next evening check.</p>
      ) : criteria.length === 0 ? (
        <p className={styles.note}>No criteria are being watched.</p>
      ) : (
        <ul className={styles.list}>
          {criteria.map((c) => (
            <li key={c.id} className={styles.criterion} data-state={!c.enabled ? 'off' : c.breached ? 'breached' : 'watching'}>
              <div className={styles.criterionHead}>
                <strong>{describeCriterion(c)}</strong>
                <span className={styles.criterionState}>{!c.enabled ? 'Off' : c.breached ? 'Breached' : 'Watching'}</span>
              </div>
              {c.why && <p className={styles.note}>{c.why}</p>}
              {c.enabled && c.breached && <Evidence evidence={evidence?.[c.metric]} />}
              <div className={styles.criterionActions}>
                <button type="button" className={styles.linkBtn} onClick={() => changeCriterion(c.id, c.enabled ? 'disable' : 'enable')}>
                  {c.enabled ? 'Turn off' : 'Turn on'}
                </button>
                <button type="button" className={styles.linkBtn} onClick={() => changeCriterion(c.id, 'remove')}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {criteriaError && (
        <p className={styles.note} role="alert">
          {criteriaError}
        </p>
      )}
      <p className={styles.note}>Checked every evening with no AI. A breach is logged in the journal and sent to your alert channels as a point to review the thesis, never as a recommendation.</p>
    </section>
  );
  const staleNote = dossier ? staleValuationNote(dossier.generatedAt, now, livePeLabel) : null;
  const thesis = (
    <>
      {staleNote && <p className={styles.note}>{staleNote}</p>}
      {!dossier ? (
        <p className={styles.note}>{statusNote ?? 'The dossier is being built. It appears here once the analyst has finished the first review.'}</p>
      ) : (
        <>
          <section>
            <h3 className={styles.h}>Summary</h3>
            <p className={styles.text}>{dossier.summary}</p>
            {dossier.business && <p className={styles.text}>{dossier.business}</p>}
          </section>
          {dossier.strengths.length > 0 && (
            <section>
              <h3 className={styles.h}>What the data supports</h3>
              <ul className={styles.list}>
                {dossier.strengths.map((p) => (
                  <li key={p.title} className={`${styles.pillar} ${styles.good}`}>
                    <strong>{p.title}.</strong> {p.text}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {dossier.vulnerabilities.length > 0 && (
            <section>
              <h3 className={styles.h}>Where it is weak or thin</h3>
              <ul className={styles.list}>
                {dossier.vulnerabilities.map((p) => (
                  <li key={p.title} className={`${styles.pillar} ${styles.bad}`}>
                    <strong>{p.title}.</strong> {p.text}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {dossier.notAvailable.length > 0 && <p className={styles.note}>Not assessed (not in our data): {dossier.notAvailable.join(', ')}.</p>}
        </>
      )}
      {criteriaSection}
    </>
  );

  const journalSection = (
    <section>
      <h3 className={styles.h}>Journal</h3>
      {journal.length === 0 ? (
        <p className={styles.note}>Nothing logged yet. The analyst writes an entry when something material happens: a big price move, a volume spike, new news or a filing, or new results.</p>
      ) : (
        <ol className={styles.journal}>
          {journal.map((e) => (
            <li key={e.id} className={styles.entry} data-alert={e.alert}>
              <div className={styles.entryHead}>
                <span className={styles.kind}>{kindLabel(e.kind)}</span>
                {e.kind !== 'initiation' && <span className={styles.tag} data-tag={classifyEntry(e)}>{TAG[classifyEntry(e)]}</span>}
                {e.impact && <span className={`${styles.impact} ${styles[`impact_${e.impact}`]}`}>{e.impact}</span>}
                <span className={styles.when}>{agoLabel(e.ts, now)}</span>
              </div>
              <p className={styles.entryTitle}>{e.title}</p>
              {e.body && <p className={styles.text}>{e.body}</p>}
              {e.sourceUrl && (
                <a className={styles.linkBtn} href={safeHref(e.sourceUrl)} target="_blank" rel="noopener noreferrer">
                  Source: {sourceHost(e.sourceUrl)}
                </a>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );

  const recentChanges = journal.filter((e) => e.kind !== 'initiation' && now.getTime() - new Date(e.ts).getTime() <= RECENT_DAYS * 86_400_000).slice(0, RECENT_MAX);
  const changed = (
    <section>
      <h3 className={styles.h}>What changed recently</h3>
      {recentChanges.length === 0 ? (
        <p className={styles.note}>Nothing material in the last {RECENT_DAYS} days.</p>
      ) : (
        <ul className={styles.list}>
          {recentChanges.map((e) => (
            <li key={e.id} className={styles.entry} data-alert={e.alert}>
              <div className={styles.entryHead}>
                <span className={styles.kind}>{kindLabel(e.kind)}</span>
                <span className={styles.tag} data-tag={classifyEntry(e)}>{TAG[classifyEntry(e)]}</span>
                <span className={styles.when}>{agoLabel(e.ts, now)}</span>
              </div>
              <p className={styles.entryTitle}>{e.title}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const baselines = (criteria ?? []).filter((c) => c.baseline !== null);
  const knows = (
    <>
      {dossier && (
        <p className={styles.note}>
          Dossier written {agoLabel(dossier.generatedAt, now)}
          {dossier.model ? ` by ${dossier.model}` : ''}; {journal.filter((e) => e.kind !== 'initiation').length} logged events.
        </p>
      )}
      <MemoryPanel memory={load.detail.memory ?? { facts: [], openQuestions: [], deltas: [], updatedAt: null }} now={now} gaps={dossier?.notAvailable ?? []} error={memoryError} onChange={changeMemory} />
    </>
  );

  const promoter = baselines.filter((c) => c.metric === 'promoterHolding' || c.metric === 'promoterChange4q');
  const governance = (
    <section>
      <h3 className={styles.h}>Governance &amp; management</h3>
      {promoter.length > 0 && (
        <ul className={styles.list}>
          {promoter.map((c) => (
            <li key={c.id} className={styles.entry}>
              Promoter holding, when watching began: {describeCriterion(c)} (then {c.baseline}).
            </li>
          ))}
        </ul>
      )}
      <p className={styles.note}>
        Not available in our data. We do not have structured information on management track record, board composition, related-party dealings or promoter pledging, so the analyst does
        not assess them and will not guess.
      </p>
    </section>
  );

  const disclaimer = <p className={styles.note}>AI-generated notes from public data, not investment advice.</p>;

  if (!tabbed) {
    return (
      <div className={styles.root}>
        {thesis}
        {journalSection}
        {disclaimer}
      </div>
    );
  }
  return (
    <div className={styles.root}>
      <p className={styles.banner}>The analyst writes and updates the thesis when something material happens. You can correct or add to what it remembers on the What it knows tab.</p>
      <div className={styles.tabs} role="tablist" aria-label="Dossier sections" onKeyDown={onRovingKeys}>
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" id={`dossier-tab-${t.id}`} aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} aria-controls="dossier-panel" className={styles.tab} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div id="dossier-panel" role="tabpanel" aria-labelledby={`dossier-tab-${tab}`} className={styles.panel}>
        {tab === 'thesis' && (
          <>
            {breachedCriteria.length > 0 && (
              <section className={styles.breachBox} aria-label="Thesis breach">
                <h3 className={styles.h}>Thesis breach</h3>
                <ul className={styles.list}>
                  {breachedCriteria.map((c) => (
                    <li key={c.id}>
                      <strong>{describeCriterion(c)}</strong>
                      <Evidence evidence={evidence?.[c.metric]} />
                    </li>
                  ))}
                </ul>
                <p className={styles.note}>A point to review the thesis, never a recommendation.</p>
              </section>
            )}
            {dossier && changed}
            {thesis}
          </>
        )}
        {tab === 'journal' && journalSection}
        {tab === 'knows' && knows}
        {tab === 'governance' && governance}
      </div>
      {disclaimer}
    </div>
  );
}
