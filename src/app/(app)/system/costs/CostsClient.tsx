'use client';

import { useState } from 'react';
import type { Controls, ControlsPatch, SwitchName } from '@/lib/costs/controls';
import type { CostReport, Headroom } from '@/lib/costs/report';
import shared from '../page.module.css';
import styles from './Costs.module.css';

const SWITCH_COPY: Record<SwitchName, { label: string; detail: string }> = {
  operatorAi: { label: 'Operator AI', detail: 'Calls on the deployment key. Users’ own keys keep working.' },
  emails: { label: 'Emails', detail: 'Alert, welcome and account emails. In-app notifications continue.' },
  scheduledJobs: { label: 'Scheduled jobs', detail: 'Alert checks, briefs, analysts and indexing. The status check and account deletion still run.' },
};

const FIELDS = [
  { group: 'limits', key: 'operatorAiCalls', label: 'Operator AI calls a day', blank: 'No limit', whole: true },
  { group: 'limits', key: 'emails', label: 'Emails a day', blank: 'No limit', whole: true },
  { group: 'rates', key: 'inputPerMillion', label: '₹ per million input tokens', blank: 'Not set', whole: false },
  { group: 'rates', key: 'outputPerMillion', label: '₹ per million output tokens', blank: 'Not set', whole: false },
] as const;

const count = (n: number) => n.toLocaleString('en-IN');
const valuesOf = (c: Controls): Record<string, string> =>
  Object.fromEntries(FIELDS.map((f) => [f.key, String((c[f.group] as Record<string, number | null>)[f.key] ?? '')]));

function HeadroomRow({ item }: { item: Headroom }) {
  const known = item.used !== null && item.allowance !== null;
  return (
    <tr>
      <td>{item.service}</td>
      <td className={shared.mono}>{known ? `${count(item.used!)} of ${count(item.allowance!)} ${item.unit}` : 'Not measured'}</td>
      <td>{item.note}</td>
    </tr>
  );
}

export function CostsClient({ initial }: { initial: CostReport }) {
  const [report, setReport] = useState(initial);
  const [form, setForm] = useState(() => valuesOf(initial.controls));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const save = async (patch: ControlsPatch, done: string) => {
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch('/api/system/costs', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Could not save.');
      const fresh = await (await fetch('/api/system/costs', { cache: 'no-store' })).json();
      if (!fresh.success) throw new Error('Saved, but the figures could not be reloaded.');
      setReport(fresh.data);
      setMessage(done);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const saveNumbers = () => {
    const group = (name: 'limits' | 'rates') =>
      Object.fromEntries(FIELDS.filter((f) => f.group === name).map((f) => [f.key, form[f.key].trim() === '' ? null : Number(form[f.key])]));
    void save({ limits: group('limits'), rates: group('rates') } as ControlsPatch, 'Limits and rates saved.');
  };

  const { today, last30Days, controls } = report;
  const tiles = [
    { label: 'Operator AI calls today', value: count(today.ai.calls) },
    { label: 'Operator AI calls, 30 days', value: count(last30Days.ai.calls) },
    { label: 'Tokens, 30 days', value: count(last30Days.ai.inputTokens + last30Days.ai.outputTokens) },
    { label: 'Estimated cost, 30 days', value: report.estimatedRupees30Days === null ? 'Set rates' : `₹${count(report.estimatedRupees30Days)}` },
    { label: 'Emails today', value: count(today.email.calls) },
    { label: 'Scheduled job runs today', value: count(report.jobRunsToday) },
  ];

  return (
    <>
      <p className={styles.message} role="status">{message}</p>
      <div className={shared.componentGrid}>
        {tiles.map((t) => (
          <div key={t.label} className={shared.componentCard}>
            <p className={shared.componentDetail}>{t.label}</p>
            <p className={styles.figure}>{t.value}</p>
          </div>
        ))}
      </div>

      <h2 className={shared.sectionTitle}>Kill switches</h2>
      <div className={shared.componentGrid}>
        {(Object.keys(SWITCH_COPY) as SwitchName[]).map((name) => {
          const off = controls.stopped[name];
          return (
            <div key={name} className={shared.componentCard}>
              <div className={shared.componentCardHead}>
                <span className={shared.componentLabel}>{SWITCH_COPY[name].label}</span>
                <span className={`${shared.pill} ${off ? shared.pill_down : shared.pill_operational}`}>{off ? 'Stopped' : 'Running'}</span>
              </div>
              <p className={shared.componentDetail}>{SWITCH_COPY[name].detail}</p>
              <button
                type="button"
                role="switch"
                aria-checked={!off}
                aria-label={`${SWITCH_COPY[name].label}: ${off ? 'stopped' : 'running'}`}
                className={`${shared.refreshBtn} ${styles.action}`}
                disabled={busy}
                onClick={() => void save({ stopped: { [name]: !off } }, `${SWITCH_COPY[name].label} ${off ? 'resumed' : 'stopped'}.`)}
              >
                {off ? 'Resume' : 'Stop'}
              </button>
            </div>
          );
        })}
      </div>

      <h2 className={shared.sectionTitle}>Daily limits and token rates</h2>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          saveNumbers();
        }}
      >
        {FIELDS.map((f) => (
          <label key={f.key} className={styles.field}>
            {f.label}
            <input
              type="number"
              min={0}
              step={f.whole ? 1 : 'any'}
              placeholder={f.blank}
              value={form[f.key]}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
            />
          </label>
        ))}
        <button type="submit" className={shared.refreshBtn} disabled={busy}>Save</button>
      </form>

      <h2 className={shared.sectionTitle}>Free-tier room</h2>
      <div className={shared.tableWrap}>
        <table className={shared.table}>
          <thead><tr><th>Service</th><th>Used</th><th>Note</th></tr></thead>
          <tbody>{report.headroom.map((h) => <HeadroomRow key={h.service} item={h} />)}</tbody>
        </table>
      </div>

      <h2 className={shared.sectionTitle}>By day</h2>
      <p className={shared.introNote}>Job runs exclude the status check and account deletion.</p>
      <div className={shared.tableWrap}>
        <table className={shared.table}>
          <thead><tr><th>Day</th><th>AI calls</th><th>Tokens</th><th>Emails</th><th>Job runs</th></tr></thead>
          <tbody>
            {report.days.length === 0 && <tr><td colSpan={5} className={shared.emptyRow}>Nothing counted yet.</td></tr>}
            {report.days.map((d) => (
              <tr key={d.day}>
                <td className={shared.mono}>{d.day}</td>
                <td>{count(d.aiCalls)}</td>
                <td>{count(d.tokens)}</td>
                <td>{count(d.emails)}</td>
                <td>{count(d.jobRuns)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
