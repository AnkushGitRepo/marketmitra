import { describe, expect, it } from 'vitest';
import type { PersonRow } from './userReport';
import { PEOPLE_PAGE_SIZE, pageOf, queryPeople, toCsv } from './userPeople';

const NOW = new Date('2026-12-24T00:00:00Z');
const DAY = 24 * 3600 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

const none = { holdings: null, watchlists: null, alerts: null, mitra: null, notes: null, analysts: null, tokens: null };
const person = (id: string, over: Partial<PersonRow> = {}): PersonRow => ({
  id,
  name: id,
  email: `${id}@example.com`,
  joinedAt: ago(10),
  lastActiveAt: ago(1),
  status: 'active',
  hasKey: false,
  providers: [],
  aiCalls7d: 0,
  counts: { ...none, holdings: 0 },
  ...over,
});

const rows = [
  person('ann', { joinedAt: ago(30), lastActiveAt: ago(2), hasKey: true, providers: ['gemini'], counts: { ...none, holdings: 5 } }),
  person('bob', { joinedAt: ago(5), lastActiveAt: null, counts: { ...none, holdings: 1 } }),
  person('cy', { joinedAt: ago(1), lastActiveAt: ago(60), name: null, email: 'cy@work.io', counts: { ...none, holdings: null } }),
];

describe('queryPeople', () => {
  const q = (over: Partial<Parameters<typeof queryPeople>[1]> = {}) =>
    queryPeople(rows, { filter: 'all', search: '', sort: 'joined', dir: 'desc', now: NOW, ...over }).map((r) => r.id);

  it('filters by activity and by key', () => {
    expect(q({ filter: 'active7d' })).toEqual(['ann']);
    expect(q({ filter: 'inactive30d' })).toEqual(['cy', 'bob']);
    expect(q({ filter: 'withKey' })).toEqual(['ann']);
    expect(q({ filter: 'noKey' })).toEqual(['cy', 'bob']);
  });

  it('searches name, email and id without regard to case', () => {
    expect(q({ search: 'WORK.IO' })).toEqual(['cy']);
    expect(q({ search: 'an' })).toEqual(['ann']);
  });

  it('sorts both ways and always puts missing values last', () => {
    expect(q({ sort: 'joined', dir: 'asc' })).toEqual(['ann', 'bob', 'cy']);
    expect(q({ sort: 'lastActive', dir: 'desc' })).toEqual(['ann', 'cy', 'bob']);
    expect(q({ sort: 'lastActive', dir: 'asc' })).toEqual(['cy', 'ann', 'bob']);
    expect(q({ sort: 'holdings', dir: 'desc' })).toEqual(['ann', 'bob', 'cy']);
    expect(q({ sort: 'holdings', dir: 'asc' })).toEqual(['bob', 'ann', 'cy']);
  });

  it('does not change the rows it was given', () => {
    const before = rows.map((r) => r.id);
    q({ sort: 'joined', dir: 'asc' });
    expect(rows.map((r) => r.id)).toEqual(before);
  });
});

describe('pageOf', () => {
  const many = Array.from({ length: PEOPLE_PAGE_SIZE * 2 + 3 }, (_, i) => person(`u${i}`));
  it('cuts a page and reports how many pages there are', () => {
    expect(pageOf(many, 1)).toMatchObject({ pages: 3, page: 1 });
    expect(pageOf(many, 3).rows).toHaveLength(3);
  });
  it('keeps a page number that is out of range inside the range', () => {
    expect(pageOf(many, 99).page).toBe(3);
    expect(pageOf(many, 0).page).toBe(1);
    expect(pageOf([], 1)).toEqual({ rows: [], page: 1, pages: 1 });
  });
});

describe('toCsv', () => {
  it('writes a header and one line per person, with blanks for missing figures', () => {
    const lines = toCsv([rows[0], rows[2]]).trimEnd().split('\r\n');
    expect(lines[0]).toContain('Email');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('ann@example.com');
    expect(lines[1]).toContain('Yes');
    expect(lines[2]).toContain('cy@work.io');
  });

  it('quotes commas, quotes and line breaks', () => {
    const csv = toCsv([person('x', { name: 'Doe, "Jane"\nSmith' })]);
    expect(csv).toContain('"Doe, ""Jane""\nSmith"');
  });

  it('stops a cell from being read as a spreadsheet formula', () => {
    const csv = toCsv([person('x', { name: '=HYPERLINK("http://evil.example")' }), person('y', { name: '+1' }), person('z', { name: '@sum' })]);
    expect(csv).not.toMatch(/(^|,)"?=HYPERLINK/m);
    expect(csv).toContain(`'=HYPERLINK`);
    expect(csv).toContain(`'+1`);
    expect(csv).toContain(`'@sum`);
  });
});
