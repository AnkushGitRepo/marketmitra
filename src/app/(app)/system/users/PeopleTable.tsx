'use client';

import { useMemo, useState } from 'react';
import { PEOPLE_PAGE_SIZE, pageOf, queryPeople, type PeopleFilter, type PeopleSort, type SortDirection } from '@/lib/admin/userPeople';
import { formatCount, formatDateTime, formatDay, providerLabel, relativeAge } from '@/lib/admin/userFormat';
import { FEATURES, FEATURE_LABEL, type PersonRow, type PersonStatus } from '@/lib/admin/userReport';
import styles from './Users.module.css';

// The People table (#652, ADR 0116): who they are, when they joined and were last active, whether they have a key, and how much of each
// feature they use. Counts only. Sorting, filtering and paging happen here on the rows already loaded.

interface PeopleTableProps {
  readonly people: readonly PersonRow[];
  /** The report's own time, so server and browser agree on "2 h ago". */
  readonly asOf: string;
}

const FILTERS: readonly { id: PeopleFilter; label: string }[] = [
  { id: 'all', label: 'Everyone' },
  { id: 'active7d', label: 'Active in 7 days' },
  { id: 'inactive30d', label: 'Inactive 30+ days' },
  { id: 'withKey', label: 'With an AI key' },
  { id: 'noKey', label: 'No AI key' },
];

const COLUMNS: readonly { sort: PeopleSort; label: string; right?: boolean }[] = [
  { sort: 'joined', label: 'Joined' },
  { sort: 'lastActive', label: 'Last active' },
  { sort: 'aiCalls7d', label: 'AI calls, 7 d', right: true },
  ...FEATURES.map((f) => ({ sort: f as PeopleSort, label: f === 'mitra' ? 'Mitra' : FEATURE_LABEL[f], right: true })),
];

const STATUS_BADGE: Readonly<Partial<Record<PersonStatus, { text: string; className: string }>>> = {
  deactivated: { text: 'Deactivated', className: styles.badgeWarn },
  pending_deletion: { text: 'Pending deletion', className: styles.badgeLoss },
  banned: { text: 'Banned', className: styles.badgeLoss },
};

export function PeopleTable({ people, asOf }: PeopleTableProps) {
  const [filter, setFilter] = useState<PeopleFilter>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<PeopleSort>('joined');
  const [dir, setDir] = useState<SortDirection>('desc');
  const [page, setPage] = useState(1);
  const now = useMemo(() => new Date(asOf), [asOf]);

  const matches = useMemo(() => queryPeople(people, { filter, search, sort, dir, now }), [people, filter, search, sort, dir, now]);
  const shown = pageOf(matches, page);

  const choose = (next: PeopleSort) => {
    setPage(1);
    if (next === sort) setDir(dir === 'asc' ? 'desc' : 'asc');
    else {
      setSort(next);
      setDir(next === 'name' ? 'asc' : 'desc');
    }
  };
  const ariaSort = (s: PeopleSort) => (s === sort ? (dir === 'asc' ? 'ascending' : 'descending') : 'none');
  const arrow = (s: PeopleSort) => (s === sort ? (dir === 'asc' ? '↑' : '↓') : '');

  return (
    <section className={styles.card} aria-labelledby="people">
      <div className={styles.cardHead}>
        <h2 id="people" className={styles.h2}>People</h2>
        <p className={styles.lede}>One row per account. Names, dates and counts only; nothing a person wrote or holds.</p>
      </div>

      <div className={styles.toolbar}>
        <input
          className={styles.search}
          type="search"
          value={search}
          placeholder="Search name, email or ID"
          aria-label="Search people by name, email or ID"
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <div className={styles.chips} role="group" aria-label="Filter people">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={styles.chip}
              aria-pressed={filter === f.id}
              onClick={() => {
                setFilter(f.id);
                setPage(1);
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
        <span className={styles.count} role="status">
          {formatCount(matches.length)} of {formatCount(people.length)} people
        </span>
      </div>

      {matches.length === 0 ? (
        <p className={styles.empty}>No one matches. Clear the search or choose another filter.</p>
      ) : (
        <>
          <div className={styles.scroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col" className={styles.firstCol} aria-sort={ariaSort('name')}>
                    <button type="button" className={styles.sortBtn} data-active={sort === 'name'} onClick={() => choose('name')}>
                      Person {arrow('name')}
                    </button>
                  </th>
                  <th scope="col">AI key</th>
                  {COLUMNS.map((c) => (
                    <th key={c.sort} scope="col" className={c.right ? styles.right : undefined} aria-sort={ariaSort(c.sort)}>
                      <button type="button" className={styles.sortBtn} data-active={sort === c.sort} onClick={() => choose(c.sort)}>
                        {c.label} {arrow(c.sort)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.rows.map((p) => {
                  const status = STATUS_BADGE[p.status];
                  return (
                    <tr key={p.id}>
                      <td className={styles.firstCol}>
                        <p className={styles.who}>{p.name ?? p.email ?? p.id}</p>
                        {p.name && p.email && <p className={styles.whoMail}>{p.email}</p>}
                        {status && <span className={`${styles.badge} ${status.className}`}>{status.text}</span>}
                      </td>
                      <td>
                        {p.hasKey === null ? '—' : p.hasKey ? <span className={`${styles.badge} ${styles.badgeYes}`}>{p.providers.map(providerLabel).join(', ')}</span> : <span className={styles.badge}>None</span>}
                      </td>
                      <td className={styles.nowrap}>{formatDay(p.joinedAt)}</td>
                      <td className={styles.nowrap} title={p.lastActiveAt ? formatDateTime(p.lastActiveAt) : 'No activity recorded'}>{relativeAge(p.lastActiveAt, now)}</td>
                      <td className={styles.right}>{formatCount(p.aiCalls7d)}</td>
                      {FEATURES.map((f) => (
                        <td key={f} className={styles.right}>{formatCount(p.counts[f])}</td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <nav className={styles.pager} aria-label="People pages">
            <button type="button" className={`${styles.btn} ${styles.btnSecondary}`} disabled={shown.page <= 1} onClick={() => setPage(shown.page - 1)}>
              Previous
            </button>
            <span>
              Page {formatCount(shown.page)} of {formatCount(shown.pages)} · {PEOPLE_PAGE_SIZE} a page
            </span>
            <button type="button" className={`${styles.btn} ${styles.btnSecondary}`} disabled={shown.page >= shown.pages} onClick={() => setPage(shown.page + 1)}>
              Next
            </button>
          </nav>
        </>
      )}
    </section>
  );
}
