import { describe, expect, it } from 'vitest';
import { buildUserReport, type AccountUser, type UserReportInput } from './userReport';

const NOW = new Date('2026-12-24T01:00:00Z'); // 06:30 on 24 Dec in India
const DAY = 24 * 3600 * 1000;
const at = (iso: string) => new Date(iso).getTime();

const user = (id: string, createdIso: string, lastIso: string | null, extra: Partial<AccountUser> = {}): AccountUser => ({
  id,
  name: id.toUpperCase(),
  email: `${id}@example.com`,
  createdAt: at(createdIso),
  lastActiveAt: lastIso ? at(lastIso) : null,
  banned: false,
  ...extra,
});

const base = (users: AccountUser[], extra: Partial<UserReportInput> = {}): UserReportInput => ({
  users,
  totalUsers: users.length,
  counts: {},
  keys: null,
  aiUse: null,
  settings: null,
  lifecycle: null,
  now: NOW,
  ...extra,
});

describe('headline and growth', () => {
  it('buckets joined-today by the India day, not the UTC day', () => {
    const report = buildUserReport(
      base([
        user('a', '2026-12-23T19:00:00Z', null), // 00:30 IST on 24 Dec: today in India, still 23 Dec in UTC
        user('b', '2026-12-23T18:00:00Z', null), // 23:30 IST on 23 Dec: yesterday
        user('c', '2026-12-10T08:00:00Z', null),
      ])
    );
    expect(report.headline.joinedToday).toBe(1);
    expect(report.headline.joined7d).toBe(2);
    expect(report.headline.joined30d).toBe(3);
    expect(report.headline.total).toBe(3);
  });

  it('gives thirty days of signups, oldest first, with zeros kept', () => {
    const report = buildUserReport(base([user('a', '2026-12-23T19:00:00Z', null)]));
    expect(report.signups).toHaveLength(30);
    expect(report.signups[29]).toEqual({ day: '2026-12-24', count: 1 });
    expect(report.signups[0].day).toBe('2025-11-25'.replace('2025', '2026'));
    expect(report.signups.slice(0, 29).every((d) => d.count === 0)).toBe(true);
  });

  it('says the list is truncated when Clerk holds more users than were read', () => {
    const report = buildUserReport(base([user('a', '2026-12-01T00:00:00Z', null)], { totalUsers: 9000 }));
    expect(report.truncated).toBe(true);
    expect(report.headline.total).toBe(9000);
  });
});

describe('activity', () => {
  it('puts every user in exactly one band, and counts no recorded activity as its own band', () => {
    const t = NOW.getTime();
    const report = buildUserReport(
      base([
        user('a', '2026-01-01T00:00:00Z', new Date(t - 2 * 3600e3).toISOString()),
        user('b', '2026-01-01T00:00:00Z', new Date(t - 3 * DAY).toISOString()),
        user('c', '2026-01-01T00:00:00Z', new Date(t - 20 * DAY).toISOString()),
        user('d', '2026-01-01T00:00:00Z', new Date(t - 90 * DAY).toISOString()),
        user('e', '2026-01-01T00:00:00Z', null),
      ])
    );
    expect(report.activity.map((b) => [b.key, b.count])).toEqual([
      ['h24', 1],
      ['d7', 1],
      ['d30', 1],
      ['older', 1],
      ['none', 1],
    ]);
    expect(report.headline.active24h).toBe(1);
    expect(report.headline.active7d).toBe(2);
    expect(report.headline.active30d).toBe(3);
  });
});

describe('AI keys', () => {
  const users = [
    user('a', '2026-12-01T00:00:00Z', null),
    user('b', '2026-12-01T00:00:00Z', null),
    user('c', '2026-12-01T00:00:00Z', null),
    user('d', '2026-12-01T00:00:00Z', null),
  ];

  it('counts distinct people with a key, providers once per person, and people with several keys', () => {
    const report = buildUserReport(
      base(users, {
        keys: new Map([
          ['a', ['gemini']],
          ['b', ['openrouter', 'openrouter', 'anthropic']],
          ['gone', ['gemini']], // a deleted account is not counted
        ]),
      })
    );
    expect(report.keys).toMatchObject({ withKey: 2, withoutKey: 2, multipleKeys: 1 });
    expect(report.keys?.providers).toEqual([
      { provider: 'anthropic', users: 1 },
      { provider: 'gemini', users: 1 },
      { provider: 'openrouter', users: 1 },
    ]);
    expect(report.headline.withKey).toBe(2);
  });

  it('counts AI use of people who are still users, and how many key holders used it', () => {
    const report = buildUserReport(
      base(users, {
        keys: new Map([
          ['a', ['gemini']],
          ['b', ['gemini']],
        ]),
        aiUse: new Map([
          ['a', { calls: 10, tokens: 4000 }],
          ['gone', { calls: 99, tokens: 99 }],
          ['c', { calls: 1, tokens: 10 }],
        ]),
      })
    );
    expect(report.keys).toMatchObject({ keyHoldersUsingAi: 1, aiCalls7d: 11, aiTokens7d: 4010 });
  });

  it('shows the whole section as unavailable, not zero, when the keys could not be read', () => {
    const report = buildUserReport(base(users));
    expect(report.keys).toBeNull();
    expect(report.headline.withKey).toBeNull();
    expect(report.people.every((p) => p.hasKey === null)).toBe(true);
  });
});

describe('adoption and milestones', () => {
  const users = [
    user('a', '2026-12-01T00:00:00Z', '2026-12-20T00:00:00Z'),
    user('b', '2026-12-01T00:00:00Z', '2026-12-01T03:00:00Z'),
    user('c', '2026-12-23T00:00:00Z', null),
    user('d', '2026-12-01T00:00:00Z', null),
  ];

  it('works out users, share, median and largest among the people who use a feature', () => {
    const report = buildUserReport(base(users, { counts: { holdings: new Map([['a', 2], ['b', 6], ['c', 10], ['gone', 50]]) } }));
    const row = report.adoption.find((r) => r.feature === 'holdings');
    expect(row).toEqual({ feature: 'holdings', label: 'Holdings', users: 3, share: 0.75, median: 6, max: 10 });
  });

  it('shows a feature as unavailable when its source failed', () => {
    const report = buildUserReport(base(users));
    expect(report.adoption.find((r) => r.feature === 'alerts')).toMatchObject({ users: null, share: null, median: null, max: null });
  });

  it('counts a person as having come back only when active more than a day after joining', () => {
    const report = buildUserReport(base(users, { keys: new Map([['a', ['gemini']]]), counts: { holdings: new Map([['a', 1]]) } }));
    const by = Object.fromEntries(report.milestones.map((m) => [m.key, m.users]));
    expect(by.signedUp).toBe(4);
    expect(by.key).toBe(1);
    expect(by.holding).toBe(1);
    expect(by.returned).toBe(1);
    expect(by.alert).toBeNull();
  });
});

describe('people', () => {
  it('carries only names, dates, status and counts, newest first', () => {
    const report = buildUserReport(
      base(
        [user('old', '2026-11-01T00:00:00Z', null), user('new', '2026-12-20T00:00:00Z', '2026-12-23T00:00:00Z', { banned: false })],
        {
          counts: { holdings: new Map([['new', 4]]) },
          keys: new Map([['new', ['gemini']]]),
          lifecycle: new Map([['old', 'deactivated']]),
        }
      )
    );
    expect(report.people.map((p) => p.id)).toEqual(['new', 'old']);
    expect(report.people[0]).toEqual({
      id: 'new',
      name: 'NEW',
      email: 'new@example.com',
      joinedAt: '2026-12-20T00:00:00.000Z',
      lastActiveAt: '2026-12-23T00:00:00.000Z',
      status: 'active',
      hasKey: true,
      providers: ['gemini'],
      aiCalls7d: null,
      counts: { holdings: 4, watchlists: null, alerts: null, mitra: null, notes: null, analysts: null, tokens: null },
    });
    expect(report.people[1].status).toBe('deactivated');
    expect(report.accounts).toEqual({ deactivated: 1, pendingDeletion: 0 });
  });

  it('marks a banned account', () => {
    const report = buildUserReport(base([user('x', '2026-12-01T00:00:00Z', null, { banned: true })]));
    expect(report.people[0].status).toBe('banned');
  });
});
