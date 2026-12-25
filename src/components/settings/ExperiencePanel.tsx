'use client';

import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import {
  EXPERIENCE_SCOPES,
  MAX_EXPERIENCE_CHARS,
  MAX_EXPERIENCE_RULES,
  MAX_REFLECTIONS_PER_DAY,
  MAX_TRIGGER_CHARS,
  type ExperienceRule,
  type ExperienceScope,
} from '@/lib/mitra-harness/experience/rules';
import styles from './ExperiencePanel.module.css';

interface ExperiencePanelProps {
  /** Adaptive learning switch state. Off: no reflection runs and learned habits are paused until re-enabled. */
  readonly enabled: boolean;
}

interface ExperienceResponse {
  readonly items: ExperienceRule[];
  readonly reflectionsToday: number;
  readonly dailyCap: number;
}

const SCOPE_LABEL: Record<ExperienceScope, string> = {
  workflow: 'Workflow',
  tool: 'Tool use',
  format: 'Formatting',
};

const EVIDENCE_LABEL: Record<ExperienceRule['evidence'], string> = {
  thumbs_down: 'from feedback',
  retry_contrast: 'from retry',
  tool_failure: 'from tool check',
};

const when = (d: Date | string): string =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Lists and manages Mitra's learned workflow, tool, and formatting habits (#480). */
export function ExperiencePanel({ enabled }: ExperiencePanelProps) {
  const [items, setItems] = useState<ExperienceRule[] | null>(null);
  const [reflectionsToday, setReflectionsToday] = useState(0);
  const [dailyCap, setDailyCap] = useState(MAX_REFLECTIONS_PER_DAY);
  const [scope, setScope] = useState<ExperienceScope>('workflow');
  const [trigger, setTrigger] = useState('');
  const [rule, setRule] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);

  const read = useCallback(async (): Promise<{ data: ExperienceResponse | null; failed: boolean }> => {
    try {
      const res = await fetch('/api/mitra/experience');
      const json = (await res.json().catch(() => null)) as { data?: ExperienceResponse } | null;
      return { data: res.ok && json?.data ? json.data : null, failed: !res.ok };
    } catch {
      return { data: null, failed: true };
    }
  }, []);

  const load = useCallback(async () => {
    const r = await read();
    if (r.data) {
      setItems(r.data.items);
      setReflectionsToday(r.data.reflectionsToday);
      setDailyCap(r.data.dailyCap);
      setError(null);
    } else {
      setItems([]);
      setError(r.failed ? 'Could not load your learned habits.' : null);
    }
  }, [read]);

  useEffect(() => {
    let active = true;
    void read().then((r) => {
      if (!active) return;
      if (r.data) {
        setItems(r.data.items);
        setReflectionsToday(r.data.reflectionsToday);
        setDailyCap(r.data.dailyCap);
        setError(null);
      } else {
        setItems([]);
        setError(r.failed ? 'Could not load your learned habits.' : null);
      }
    });
    return () => {
      active = false;
    };
  }, [read]);

  const call = async (url: string, init: RequestInit): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, init);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(body?.error ?? 'That did not work. Please try again.');
        return false;
      }
      await load();
      return true;
    } catch {
      setError('That did not work. Check your connection and try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const ok = await call('/api/mitra/experience', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope, trigger, rule }),
    });
    if (ok) {
      setTrigger('');
      setRule('');
    }
  };

  return (
    <div className={styles.panel}>
      <p className={styles.hint}>
        {enabled
          ? `Mitra distills short workflow, tool, and formatting habits from thumbs-down feedback, retries, or tool errors (today: ${reflectionsToday} of ${dailyCap} reflection calls on your own AI key). Never runs on attachment turns or alters safety guardrails.`
          : 'Adaptive learning is off: Mitra is not reflecting on turns or applying learned workflow habits. Saved rules stay paused below until you re-enable or delete them.'}
      </p>

      {items === null ? (
        <p className={styles.empty}>Loading…</p>
      ) : items.length === 0 ? (
        <p className={styles.empty}>No learned workflow habits yet. Enable the toggle above or add one below.</p>
      ) : (
        <ul className={styles.list}>
          {items.map((item) => (
            <li key={item.id} className={`${styles.item} ${item.status === 'paused' ? styles.itemPaused : ''}`}>
              <div className={styles.body}>
                <span className={styles.text}>{item.rule}</span>
                <span className={styles.meta}>
                  {SCOPE_LABEL[item.scope]} · when: {item.trigger} · {EVIDENCE_LABEL[item.evidence]} · {item.status === 'paused' ? 'paused' : 'active'} · {when(item.updatedAt)}
                </span>
              </div>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.actionBtn}
                  disabled={busy}
                  onClick={() =>
                    void call(`/api/mitra/experience/${encodeURIComponent(item.id)}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ status: item.status === 'paused' ? 'active' : 'paused' }),
                    })
                  }
                >
                  {item.status === 'paused' ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  className={styles.delete}
                  disabled={busy}
                  aria-label={`Delete habit: ${item.rule}`}
                  onClick={() => void call(`/api/mitra/experience/${encodeURIComponent(item.id)}`, { method: 'DELETE' })}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form
        className={styles.add}
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <select
          className={styles.select}
          value={scope}
          aria-label="Habit category"
          onChange={(e) => setScope(e.target.value as ExperienceScope)}
        >
          {EXPERIENCE_SCOPES.map((s) => (
            <option key={s} value={s}>
              {SCOPE_LABEL[s]}
            </option>
          ))}
        </select>
        <input
          className={styles.triggerInput}
          value={trigger}
          maxLength={MAX_TRIGGER_CHARS}
          placeholder="When (e.g. screening sectors)"
          aria-label="When to apply habit"
          onChange={(e) => setTrigger(e.target.value)}
        />
        <input
          className={styles.ruleInput}
          value={rule}
          maxLength={MAX_EXPERIENCE_CHARS}
          placeholder="Habit (e.g. Call get_screener_options before passing sector filters)"
          aria-label="Habit rule"
          onChange={(e) => setRule(e.target.value)}
        />
        <button type="submit" className={styles.btn} disabled={busy || trigger.trim().length < 3 || rule.trim().length < 10}>
          Add
        </button>
        {items !== null && items.length > 0 && (
          <button type="button" className={styles.btn} disabled={busy} onClick={() => setConfirmAll(true)}>
            Reset all
          </button>
        )}
      </form>

      <p className={styles.small}>
        {items?.length ?? 0} of {MAX_EXPERIENCE_RULES}. Trade advice, sensitive details, and guardrail overrides are always blocked.
      </p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <ConfirmDialog
        open={confirmAll}
        title="Reset all learned habits?"
        message="Every workflow, tool, and formatting habit Mitra saved for you will be deleted. This cannot be undone."
        confirmLabel="Reset all"
        busyLabel="Resetting…"
        busy={busy}
        onConfirm={async () => {
          await call('/api/mitra/experience', { method: 'DELETE' });
          setConfirmAll(false);
        }}
        onCancel={() => setConfirmAll(false)}
      />
    </div>
  );
}
