'use client';

import { useState } from 'react';
import { agoLabel } from '@/lib/analysts/format';
import type { MemoryAction } from '@/lib/analysts/memory';
import type { AnalystMemory } from '@/lib/analysts/types';
import styles from './DossierReader.module.css';

interface MemoryPanelProps {
  readonly memory: AnalystMemory;
  readonly now: Date;
  /** What the dossier could not assess, shown with the questions the analyst is carrying. */
  readonly gaps: readonly string[];
  readonly error: string | null;
  readonly onChange: (action: MemoryAction) => void;
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
};

const Source = ({ url }: { readonly url: string | null }) =>
  url ? (
    <a className={styles.linkBtn} href={url} target="_blank" rel="noopener noreferrer">
      {hostOf(url)}
    </a>
  ) : null;

/** What the analyst remembers about the stock: facts with sources, changes it noticed, and open questions. The user can correct or remove any of it. */
export function MemoryPanel({ memory, now, gaps, error, onChange }: MemoryPanelProps) {
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [draft, setDraft] = useState('');

  return (
    <>
      <section>
        <h3 className={styles.h}>Facts it remembers</h3>
        {memory.facts.length === 0 ? (
          <p className={styles.note}>Nothing yet. When a check finds a news item, filing or result, the analyst searches the web and keeps the facts it can source here.</p>
        ) : (
          <ul className={styles.list}>
            {memory.facts.map((f) => (
              <li key={f.id} className={styles.entry}>
                {editing?.id === f.id ? (
                  <div className={styles.memoryEdit}>
                    <textarea className={styles.memoryInput} rows={2} maxLength={600} value={editing.text} onChange={(e) => setEditing({ id: f.id, text: e.target.value })} aria-label="Edit this fact" />
                    <div className={styles.criterionActions}>
                      <button type="button" className={styles.linkBtn} disabled={editing.text.trim() === ''} onClick={() => { onChange({ action: 'edit', id: f.id, text: editing.text }); setEditing(null); }}>
                        Save
                      </button>
                      <button type="button" className={styles.linkBtn} onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className={styles.text}>{f.fact}</p>
                    <div className={styles.criterionActions}>
                      <span className={styles.when}>{f.origin === 'user' ? 'You wrote this' : 'Found by search'} · {agoLabel(f.updatedAt, now)}</span>
                      <Source url={f.source} />
                      <button type="button" className={styles.linkBtn} onClick={() => setEditing({ id: f.id, text: f.fact })}>
                        Edit
                      </button>
                      <button type="button" className={styles.linkBtn} onClick={() => onChange({ action: 'remove', id: f.id })}>
                        Remove
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <form
          className={styles.memoryAdd}
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim() === '') return;
            onChange({ action: 'add', text: draft });
            setDraft('');
          }}
        >
          <input className={styles.memoryInput} value={draft} maxLength={600} onChange={(e) => setDraft(e.target.value)} placeholder="Add a fact the analyst should keep in mind" aria-label="Add a fact" />
          <button type="submit" className={styles.linkBtn} disabled={draft.trim() === ''}>
            Add
          </button>
        </form>
      </section>

      <section>
        <h3 className={styles.h}>Changes it noticed</h3>
        {memory.deltas.length === 0 ? (
          <p className={styles.note}>No changes recorded yet.</p>
        ) : (
          <ul className={styles.list}>
            {memory.deltas.map((d) => (
              <li key={d.id} className={styles.entry}>
                <p className={styles.text}>
                  <strong>Was:</strong> {d.was}
                  <br />
                  <strong>Now:</strong> {d.now}
                </p>
                <div className={styles.criterionActions}>
                  <span className={styles.when}>{agoLabel(d.detectedAt, now)}</span>
                  <Source url={d.source} />
                  <button type="button" className={styles.linkBtn} onClick={() => onChange({ action: 'removeDelta', id: d.id })}>
                    Dismiss
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className={styles.h}>Open questions</h3>
        {memory.openQuestions.length === 0 && gaps.length === 0 ? (
          <p className={styles.note}>None recorded.</p>
        ) : (
          <ul className={styles.list}>
            {memory.openQuestions.map((q, i) => (
              <li key={q} className={styles.entry}>
                {q}{' '}
                <button type="button" className={styles.linkBtn} onClick={() => onChange({ action: 'removeQuestion', index: i })}>
                  Remove
                </button>
              </li>
            ))}
            {gaps.map((g) => (
              <li key={g} className={styles.entry}>
                Not assessed from our data: {g}
              </li>
            ))}
          </ul>
        )}
      </section>
      {error && (
        <p className={styles.note} role="alert">
          {error}
        </p>
      )}
      <p className={styles.note}>Facts come only from pages a search returned, each with its link. Anything you edit becomes yours and the analyst will not overwrite it.</p>
    </>
  );
}
