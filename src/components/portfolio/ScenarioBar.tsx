'use client';

import { useState, type FormEvent } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import type { WhatIfLeg } from '@/lib/portfolio/rebalance';
import { MAX_SCENARIO_NAME, type Scenario } from '@/lib/portfolio/scenarios';
import styles from './RebalanceSandbox.module.css';

interface ScenarioBarProps {
  readonly initial: readonly Scenario[];
  /** The filled-in legs now in the form; saving is off while there are none. */
  readonly legs: readonly WhatIfLeg[];
  readonly onLoad: (legs: readonly WhatIfLeg[]) => void;
}

async function errorOf(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? fallback;
}

/** Saved scenarios: load one into the sandbox, delete it, or keep what is in the form under a name. */
export function ScenarioBar({ initial, legs, onLoad }: ScenarioBarProps) {
  const [saved, setSaved] = useState(initial);
  const [name, setName] = useState('');
  const [removing, setRemoving] = useState<Scenario | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exists = saved.some((s) => s.name === name.trim());

  const run = async (request: () => Promise<Response>, fallback: string, done: (res: Response) => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      const res = await request();
      if (res.ok) await done(res);
      else setError(await errorOf(res, fallback));
    } catch {
      setError('Could not reach the server. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(
      () => fetch('/api/what-if/scenarios', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, legs }) }),
      'Could not save this scenario.',
      async (res) => {
        const { data } = (await res.json()) as { data: Scenario };
        setSaved((all) => (all.some((s) => s.id === data.id) ? all.map((s) => (s.id === data.id ? data : s)) : [...all, data]));
        setName('');
      }
    );
  };

  const remove = async (id: string) => {
    await run(
      () => fetch(`/api/what-if/scenarios/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      'Could not delete this scenario.',
      async () => setSaved((all) => all.filter((s) => s.id !== id))
    );
    setRemoving(null);
  };

  return (
    <div className={styles.scenarios}>
      {saved.length > 0 ? (
        <ul className={styles.saved} aria-label="Saved scenarios">
          {saved.map((s) => (
            <li key={s.id} className={styles.savedItem}>
              <button type="button" className={styles.link} onClick={() => { onLoad(s.legs); setName(s.name); }}>{s.name}</button>
              <button data-touch="grow" type="button" className={styles.remove} disabled={busy} onClick={() => setRemoving(s)} aria-label={`Delete scenario ${s.name}`}>×</button>
            </li>
          ))}
        </ul>
      ) : null}
      {legs.length > 0 ? (
        <form className={styles.leg} onSubmit={save}>
          <input className={styles.input} value={name} maxLength={MAX_SCENARIO_NAME} onChange={(e) => setName(e.target.value)} placeholder="Scenario name" aria-label="Scenario name" />
          <button type="submit" className={styles.secondary} disabled={busy || !name.trim()}>{exists ? 'Update scenario' : 'Save scenario'}</button>
        </form>
      ) : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <ConfirmDialog
        open={removing !== null}
        title="Delete this scenario?"
        message={`“${removing?.name ?? ''}” will be deleted. This cannot be undone.`}
        confirmLabel="Delete scenario"
        busyLabel="Deleting…"
        busy={busy}
        onConfirm={() => removing && void remove(removing.id)}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
