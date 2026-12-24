import { FEATURES, FEATURE_LABEL, type Feature, type PersonRow } from './userReport';

// The People table on the admin users page and its CSV (#652, ADR 0116). Pure: the rows and the clock come in as parameters.

export const PEOPLE_PAGE_SIZE = 25;

export type PeopleFilter = 'all' | 'active7d' | 'inactive30d' | 'withKey' | 'noKey';
export type PeopleSort = 'name' | 'joined' | 'lastActive' | 'aiCalls7d' | Feature;
export type SortDirection = 'asc' | 'desc';

export interface PeopleQuery {
  readonly filter: PeopleFilter;
  readonly search: string;
  readonly sort: PeopleSort;
  readonly dir: SortDirection;
  readonly now: Date;
}

const DAY = 24 * 3600 * 1000;

function passes(row: PersonRow, filter: PeopleFilter, now: number): boolean {
  const last = row.lastActiveAt === null ? null : new Date(row.lastActiveAt).getTime();
  switch (filter) {
    case 'all':
      return true;
    case 'active7d':
      return last !== null && now - last < 7 * DAY;
    case 'inactive30d':
      return last === null || now - last >= 30 * DAY;
    case 'withKey':
      return row.hasKey === true;
    case 'noKey':
      return row.hasKey === false;
  }
}

/** The value a column sorts by; null means "not known", which always sorts last. */
function sortValue(row: PersonRow, sort: PeopleSort): number | string | null {
  switch (sort) {
    case 'name':
      return (row.name ?? row.email ?? row.id).toLowerCase();
    case 'joined':
      return new Date(row.joinedAt).getTime();
    case 'lastActive':
      return row.lastActiveAt === null ? null : new Date(row.lastActiveAt).getTime();
    case 'aiCalls7d':
      return row.aiCalls7d;
    default:
      return row.counts[sort];
  }
}

export function queryPeople(rows: readonly PersonRow[], query: PeopleQuery): PersonRow[] {
  const needle = query.search.trim().toLowerCase();
  const now = query.now.getTime();
  const sign = query.dir === 'asc' ? 1 : -1;
  return rows
    .filter((r) => passes(r, query.filter, now))
    .filter((r) => !needle || [r.name, r.email, r.id].some((v) => v?.toLowerCase().includes(needle)))
    .map((row, index) => ({ row, index, value: sortValue(row, query.sort) }))
    .sort((a, b) => {
      if (a.value === null && b.value === null) return a.index - b.index;
      if (a.value === null) return 1;
      if (b.value === null) return -1;
      const order = a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
      return order * sign || a.index - b.index;
    })
    .map((x) => x.row);
}

export function pageOf<T>(rows: readonly T[], page: number): { rows: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / PEOPLE_PAGE_SIZE));
  const current = Math.min(pages, Math.max(1, Math.floor(page) || 1));
  return { rows: rows.slice((current - 1) * PEOPLE_PAGE_SIZE, current * PEOPLE_PAGE_SIZE), page: current, pages };
}

// ---- CSV ----

/** A cell that starts with one of these is read by a spreadsheet as a formula, so it is made plain text with a leading apostrophe. */
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value: string | number | null): string {
  if (value === null) return '';
  const text = typeof value === 'number' ? String(value) : FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const yesNo = (v: boolean | null): string | null => (v === null ? null : v ? 'Yes' : 'No');

const STATUS_TEXT: Readonly<Record<PersonRow['status'], string>> = {
  active: 'Active',
  deactivated: 'Deactivated',
  pending_deletion: 'Pending deletion',
  banned: 'Banned',
};

export const CSV_HEADER: readonly string[] = [
  'Name',
  'Email',
  'User ID',
  'Joined (UTC)',
  'Last active (UTC)',
  'Status',
  'Has AI key',
  'AI providers',
  'AI calls, 7 days',
  ...FEATURES.map((f) => FEATURE_LABEL[f]),
];

/** The whole table as CSV (CRLF line ends, as spreadsheets expect). Counts only: no content, no key text. */
export function toCsv(rows: readonly PersonRow[]): string {
  const lines = [CSV_HEADER.map(cell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.name,
        r.email,
        r.id,
        r.joinedAt,
        r.lastActiveAt,
        STATUS_TEXT[r.status],
        yesNo(r.hasKey),
        r.providers.join('; ') || null,
        r.aiCalls7d,
        ...FEATURES.map((f) => r.counts[f]),
      ]
        .map(cell)
        .join(',')
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
