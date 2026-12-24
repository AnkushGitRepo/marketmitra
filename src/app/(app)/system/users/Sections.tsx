import type { ReactNode } from 'react';
import { MAILING_CATEGORIES, MAILING_INFO } from '@/lib/mailings/categories';
import { formatCompact, formatCount, formatShare, providerLabel } from '@/lib/admin/userFormat';
import type { ActivityKey, UserReport } from '@/lib/admin/userReport';
import styles from './Users.module.css';

// The sections of the admin users page (#652, ADR 0116), top to bottom in the order of the questions asked. Each takes the report and
// shows "—" for anything that could not be read; none invents a zero.

const dayLabel = (day: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${day}T00:00:00Z`));

const of = (n: number | null, total: number): number | null => (n === null || total <= 0 ? null : n / total);

function Card({ id, title, lede, children }: { id: string; title: string; lede?: string; children: ReactNode }) {
  return (
    <section className={styles.card} aria-labelledby={id}>
      <div className={styles.cardHead}>
        <h2 id={id} className={styles.h2}>
          {title}
        </h2>
        {lede && <p className={styles.lede}>{lede}</p>}
      </div>
      {children}
    </section>
  );
}

function Unavailable({ what }: { what: string }) {
  return <p className={styles.note}>— {what} could not be read just now. Refresh to try again.</p>;
}

export function Headline({ report }: { report: UserReport }) {
  const h = report.headline;
  const metrics = [
    { label: 'Total users', value: formatCount(h.total), note: `${formatCount(h.joined30d)} joined in the last 30 days` },
    { label: 'Joined today', value: formatCount(h.joinedToday), note: `${formatCount(h.joined7d)} in 7 days · ${formatCount(h.joined30d)} in 30 days` },
    { label: 'Active in 7 days', value: formatCount(h.active7d), note: `${formatShare(of(h.active7d, h.total))} of users · ${formatCount(h.active24h)} in the last 24 hours` },
    {
      label: 'With an AI key',
      value: formatCount(h.withKey),
      note: h.withKey === null ? 'Not available' : `${formatShare(of(h.withKey, h.total))} of users · ${formatCount(h.total - h.withKey)} without one`,
    },
  ];
  return (
    <div className={styles.metrics}>
      {metrics.map((m) => (
        <div key={m.label} className={styles.metric}>
          <p className={styles.metricLabel}>{m.label}</p>
          <p className={styles.metricValue}>{m.value}</p>
          <p className={styles.metricNote}>{m.note}</p>
        </div>
      ))}
    </div>
  );
}

export function Growth({ report }: { report: UserReport }) {
  const { signups, headline } = report;
  const max = Math.max(...signups.map((d) => d.count));
  const busiest = signups.find((d) => d.count === max);
  const summary =
    headline.joined30d === 0
      ? 'No one joined in the last 30 days.'
      : `${formatCount(headline.joined7d)} joined in the last 7 days and ${formatCount(headline.joined30d)} in the last 30. Busiest day: ${dayLabel(busiest?.day ?? signups[0].day)} (${formatCount(max)}).`;
  return (
    <Card id="growth" title="Growth" lede="People who joined each day, India days, last 30 days.">
      <div role="img" aria-label={summary}>
        <ol className={styles.bars} aria-hidden="true">
          {signups.map((d, i) => (
            <li
              key={d.day}
              className={`${styles.bar} ${i === signups.length - 1 ? styles.barToday : ''}`}
              style={{ height: max > 0 ? `${(d.count / max) * 100}%` : undefined }}
              title={`${dayLabel(d.day)}: ${d.count} joined`}
            />
          ))}
        </ol>
        <div className={styles.axis} aria-hidden="true">
          <span>{dayLabel(signups[0].day)}</span>
          <span>{dayLabel(signups[14].day)}</span>
          <span>Today</span>
        </div>
      </div>
      <p className={styles.summary}>{summary}</p>
    </Card>
  );
}

export function Activity({ report }: { report: UserReport }) {
  const total = report.activity.reduce((s, b) => s + b.count, 0);
  const summary = report.activity.map((b) => `${b.label}: ${b.count}`).join('; ');
  return (
    <Card id="activity" title="Activity" lede="When each person was last active, from their account. Every person is in exactly one band.">
      <div className={styles.track} role="img" aria-label={summary}>
        {report.activity.map((b) => (
          <span key={b.key} className={`${styles.seg} ${styles[`band_${b.key as ActivityKey}`]}`} style={{ width: `${total > 0 ? (b.count / total) * 100 : 0}%` }} />
        ))}
      </div>
      <ul className={styles.legend}>
        {report.activity.map((b) => (
          <li key={b.key} className={styles.legendRow}>
            <span className={`${styles.swatch} ${styles[`band_${b.key}`]}`} aria-hidden="true" />
            <span>{b.label}</span>
            <span className={styles.num}>{formatCount(b.count)}</span>
            <span className={`${styles.num} ${styles.muted}`}>{formatShare(of(b.count, total))}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function KeysSection({ report }: { report: UserReport }) {
  const keys = report.keys;
  const total = keys ? keys.withKey + keys.withoutKey : 0;
  return (
    <Card id="keys" title="AI keys" lede="Who has added their own key, and which providers they use. Counts only; key text is never read.">
      {!keys ? (
        <Unavailable what="The key figures" />
      ) : (
        <>
          <div className={styles.split}>
            <div>
              <p className={styles.splitLabel}>With a key</p>
              <p className={styles.splitValue}>{formatCount(keys.withKey)}</p>
              <p className={styles.metricNote}>{formatShare(of(keys.withKey, total))}</p>
            </div>
            <div>
              <p className={styles.splitLabel}>Without a key</p>
              <p className={styles.splitValue}>{formatCount(keys.withoutKey)}</p>
              <p className={styles.metricNote}>{formatShare(of(keys.withoutKey, total))}</p>
            </div>
          </div>
          <div className={styles.track} role="img" aria-label={`${keys.withKey} with a key, ${keys.withoutKey} without`}>
            <span className={`${styles.seg} ${styles.withKey}`} style={{ width: `${total > 0 ? (keys.withKey / total) * 100 : 0}%` }} />
          </div>
          <h3 className={styles.h3}>By provider</h3>
          {keys.providers.length === 0 ? (
            <p className={styles.note}>No one has added a key yet.</p>
          ) : (
            <ul className={styles.legend} style={{ marginTop: 0 }}>
              {keys.providers.map((p) => (
                <li key={p.provider} className={styles.legendRow} style={{ gridTemplateColumns: 'minmax(0,1fr) auto 52px' }}>
                  <span>{providerLabel(p.provider)}</span>
                  <span className={styles.num}>{formatCount(p.users)}</span>
                  <span className={`${styles.num} ${styles.muted}`}>{formatShare(of(p.users, keys.withKey))}</span>
                </li>
              ))}
            </ul>
          )}
          <p className={styles.note}>
            {formatCount(keys.multipleKeys)} {keys.multipleKeys === 1 ? 'person has' : 'people have'} more than one key. Percentages by provider are of the people with a key.
          </p>
          <h3 className={styles.h3}>AI use, last 7 days</h3>
          {keys.aiCalls7d === null ? (
            <Unavailable what="AI usage" />
          ) : (
            <p className={styles.summary} style={{ marginTop: 0 }}>
              {formatCount(keys.aiCalls7d)} calls and {formatCompact(keys.aiTokens7d)} tokens recorded against users. {formatCount(keys.keyHoldersUsingAi)} of{' '}
              {formatCount(keys.withKey)} key holders used AI. Days are UTC.
            </p>
          )}
        </>
      )}
    </Card>
  );
}

export function Adoption({ report }: { report: UserReport }) {
  return (
    <Card id="adoption" title="What people use" lede="How many people have at least one of each. Typical is the middle value among the people who use it.">
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col" className={styles.right}>People</th>
              <th scope="col">Share of users</th>
              <th scope="col" className={styles.right}>Typical</th>
              <th scope="col" className={styles.right}>Most</th>
            </tr>
          </thead>
          <tbody>
            {report.adoption.map((r) => (
              <tr key={r.feature}>
                <th scope="row" className={styles.rowHead}>
                  {r.label}
                </th>
                <td className={styles.right}>{formatCount(r.users)}</td>
                <td>
                  <span className={styles.inlineBar} aria-hidden="true">
                    <span className={styles.inlineFill} style={{ width: `${(r.share ?? 0) * 100}%` }} />
                  </span>
                  {formatShare(r.share)}
                </td>
                <td className={styles.right}>{formatCount(r.median)}</td>
                <td className={styles.right}>{formatCount(r.max)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function Milestones({ report }: { report: UserReport }) {
  return (
    <Card id="milestones" title="Milestones reached" lede="The share of all users who have done each thing. Not a strict funnel: people do these in any order.">
      <ol className={styles.miles}>
        {report.milestones.map((m) => (
          <li key={m.key} className={styles.mile}>
            <div className={styles.mileHead}>
              <span>{m.label}</span>
              <span className={styles.num}>
                {formatCount(m.users)} <span className={styles.muted}>· {formatShare(m.share)}</span>
              </span>
            </div>
            <div className={styles.track} aria-hidden="true">
              <span className={`${styles.seg} ${styles.withKey}`} style={{ width: `${(m.share ?? 0) * 100}%` }} />
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function Facts({ title, rows }: { title: string; rows: readonly (readonly [string, string])[] }) {
  return (
    <div>
      <h3 className={styles.h3} style={{ marginTop: 0 }}>{title}</h3>
      <dl className={styles.factList}>
        {rows.map(([k, v]) => (
          <div key={k} className={styles.fact}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function Preferences({ report }: { report: UserReport }) {
  const p = report.preferences;
  const total = report.headline.total;
  const accounts = report.accounts;
  return (
    <Card id="preferences" title="Preferences and accounts" lede="What people chose to switch on, and the state of their accounts.">
      {!p ? (
        <Unavailable what="The preference figures" />
      ) : (
        <div className={styles.facts}>
          <Facts
            title="Optional emails (opt-in)"
            rows={MAILING_CATEGORIES.map((c) => [MAILING_INFO[c].label, `${formatCount(p.optIns[c])} · ${formatShare(of(p.optIns[c], total))}`] as const)}
          />
          <Facts
            title="Alerts and delivery"
            rows={[
              ['Alert emails switched off', formatCount(p.alertEmailsOff)],
              ['Slack set up', formatCount(p.channels.slack)],
              ['Telegram set up', formatCount(p.channels.telegram)],
              ['WhatsApp set up', formatCount(p.channels.whatsapp)],
              ['Custom webhook set up', formatCount(p.channels.webhook)],
            ]}
          />
          <Facts title="Accounts" rows={[['Deactivated', formatCount(accounts.deactivated)], ['Pending deletion', formatCount(accounts.pendingDeletion)]]} />
        </div>
      )}
    </Card>
  );
}
