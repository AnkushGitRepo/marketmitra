import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JournalEntry } from './types';

const NOW = new Date('2026-11-12T03:00:00Z');
const state = {
  analysts: [{ symbol: 'ACC', status: 'active', dossier: { summary: 'Low debt.' } }] as Array<{ symbol: string; status: string; dossier: { summary: string } | null }>,
  entries: [] as JournalEntry[],
  route: { kind: 'send', to: 'me@example.com' } as { kind: 'send'; to: string } | { kind: 'skip'; reason: string },
  emailStatus: 'sent' as 'sent' | 'skipped' | 'error',
  claimed: true,
  holdings: [{ symbol: 'ACC', quantity: 10 }] as Array<{ symbol: string; quantity: number }>,
  quotes: [{ symbol: 'ACC', price: 100 }] as Array<{ symbol: string; price: number }>,
  quotesDown: false,
  delivered: [] as Array<{ title: string; body: string; channels: unknown }>,
  outcomes: [] as Array<[string, string | null]>,
  failedToday: null as null | { day: string; title: string; body: string; dispatch: unknown; emailDetail: string | null },
  emailOnly: [] as Array<{ to: string; title: string; key: string }>,
  deliveryThrows: false,
};

vi.mock('@/lib/holdings', () => ({ listHoldings: async () => state.holdings }));
vi.mock('@/lib/dashboard/quotes', () => ({
  getQuotes: async () => {
    if (state.quotesDown) throw new Error('quotes down');
    return state.quotes;
  },
}));
vi.mock('./store', () => ({ listAnalysts: async () => state.analysts, recentEntries: async () => state.entries }));
vi.mock('./dispatchStore', () => ({
  saveDispatch: async () => state.claimed,
  claimRetry: async () => {
    const row = state.failedToday;
    state.failedToday = null;
    return row;
  },
  setDispatchOutcome: async (_u: string, _d: string, email: string, detail: string | null) => void state.outcomes.push([email, detail]),
}));
vi.mock('@/lib/notifications/deliver', () => ({
  resolveEmailRoute: async () => state.route,
  deliverEmail: async (_u: string, p: { title: string }, to: string, key: string) => (state.emailOnly.push({ to, title: p.title, key }), { channel: 'email', status: state.emailStatus }),
  deliverNotification: async (_u: string, p: { title: string; body: string }, channels: { email?: string | false }) => (
    state.deliveryThrows && (() => { throw new Error('db down'); })(),
    state.delivered.push({ title: p.title, body: p.body, channels }),
    { notification: {}, results: channels.email ? [{ channel: 'email', status: state.emailStatus, detail: state.emailStatus === 'error' ? 'boom' : undefined }] : [] }
  ),
}));

const { previewDispatch, runDispatch, sendTestDispatch } = await import('./dispatchRun');
const entry = (over: Partial<JournalEntry> = {}): JournalEntry => ({ id: 'e', symbol: 'ACC', ts: '2026-11-11T14:00:00Z', kind: 'price', title: 'Big drop', body: null, impact: null, alert: 'high', ...over });

beforeEach(() => {
  state.entries = [entry()];
  state.holdings = [{ symbol: 'ACC', quantity: 10 }];
  state.quotes = [{ symbol: 'ACC', price: 100 }];
  state.quotesDown = false;
  state.route = { kind: 'send', to: 'me@example.com' };
  state.emailStatus = 'sent';
  state.claimed = true;
  state.delivered = [];
  state.outcomes = [];
  state.failedToday = null;
  state.emailOnly = [];
  state.deliveryThrows = false;
});

describe('runDispatch', () => {
  it('delivers a saved brief by email and in-app only, and records the outcome', async () => {
    const r = await runDispatch('u1', NOW);
    expect(r).toEqual({ kind: 'sent', report: { email: 'sent', detail: null } });
    expect(state.delivered).toHaveLength(1);
    expect(state.delivered[0].channels).toEqual({ email: 'me@example.com', emailKey: expect.stringMatching(/^morning-brief\/2026-11-12\//) });
    expect(state.outcomes).toEqual([['sent', null]]);
  });
  it('sends nothing when nothing is material, and nothing when the day was already claimed', async () => {
    state.entries = [];
    expect(await runDispatch('u1', NOW)).toEqual({ kind: 'nothing' });
    state.entries = [entry()];
    state.claimed = false;
    expect(await runDispatch('u1', NOW)).toEqual({ kind: 'already' });
    expect(state.delivered).toHaveLength(0);
  });
  it('still records the in-app brief when the email is switched off, saying why', async () => {
    state.route = { kind: 'skip', reason: 'disabled' };
    const r = await runDispatch('u1', NOW);
    expect(r).toEqual({ kind: 'sent', report: { email: 'skipped', detail: 'disabled' } });
    expect(state.delivered[0].channels).toEqual({ email: false, emailSkipped: 'disabled' });
  });
  it('sends a failed email once more, without a second in-app record (#748)', async () => {
    state.failedToday = { day: '2026-11-12', emailDetail: 'refused', title: 'Morning brief', body: 'Saved body.', dispatch: { day: '2026-11-12', title: 'Morning brief', pulse: 'p', attention: [], catalysts: [], quiet: [], analystCount: 1 } };
    state.entries = [];
    expect(await runDispatch('u1', NOW)).toEqual({ kind: 'sent', report: { email: 'sent', detail: null } });
    expect(state.emailOnly).toEqual([{ to: 'me@example.com', title: 'Morning brief', key: expect.stringMatching(/^morning-brief\/2026-11-12\/[0-9a-f]{64}$/) }]);
    expect(state.delivered).toHaveLength(0);
    expect(state.outcomes).toEqual([['sent', null]]);
    expect(await runDispatch('u1', NOW)).toEqual({ kind: 'nothing' });
  });
  it('does not retry to a user who has since switched email off (#748)', async () => {
    state.failedToday = { day: '2026-11-12', emailDetail: 'refused', title: 'Morning brief', body: 'Saved body.', dispatch: { day: '2026-11-12', title: 'Morning brief', pulse: 'p', attention: [], catalysts: [], quiet: [], analystCount: 1 } };
    state.route = { kind: 'skip', reason: 'disabled' };
    expect(await runDispatch('u1', NOW)).toEqual({ kind: 'sent', report: { email: 'skipped', detail: 'disabled' } });
    expect(state.emailOnly).toHaveLength(0);
  });
  it('marks the day failed, so it is retried, when delivery throws (#748)', async () => {
    state.deliveryThrows = true;
    await expect(runDispatch('u1', NOW)).rejects.toThrow('db down');
    expect(state.outcomes).toEqual([['failed', 'not delivered']]);
  });
  it('writes the in-app record on the retry when delivery had thrown before writing it (#748)', async () => {
    state.failedToday = { day: '2026-11-12', emailDetail: 'not delivered', title: 'Morning brief', body: 'Saved body.', dispatch: { day: '2026-11-12', title: 'Morning brief', pulse: 'p', attention: [], catalysts: [], quiet: [], analystCount: 1 } };
    await runDispatch('u1', NOW);
    expect(state.delivered).toHaveLength(1);
    expect(state.emailOnly).toHaveLength(0);
  });
  it('reports a failed email without losing the brief', async () => {
    state.emailStatus = 'error';
    expect(await runDispatch('u1', NOW)).toEqual({ kind: 'sent', report: { email: 'failed', detail: 'boom' } });
  });
});

describe('previewDispatch and sendTestDispatch', () => {
  it('previews without delivering anything', async () => {
    expect((await previewDispatch('u1', NOW))?.attention).toHaveLength(1);
    expect(state.delivered).toHaveLength(0);
  });
  it('weights each item by its share of the portfolio', async () => {
    state.holdings = [{ symbol: 'ACC', quantity: 10 }, { symbol: 'PNB', quantity: 30 }];
    state.quotes = [{ symbol: 'ACC', price: 100 }, { symbol: 'PNB', price: 100 }];
    expect((await previewDispatch('u1', NOW))?.attention[0]?.weightPct).toBe(25);
  });
  it('still previews, without weights, when quotes or holdings cannot be read', async () => {
    state.quotesDown = true;
    expect((await previewDispatch('u1', NOW))?.attention[0]?.weightPct).toBeNull();
  });
  it('sends a [Test] email of the preview, or a short test note when nothing is material', async () => {
    await sendTestDispatch('u1', NOW);
    expect(state.delivered[0].title).toMatch(/^\[Test\] Morning brief: 1 holding needs a look/);
    state.entries = [];
    await sendTestDispatch('u1', NOW);
    expect(state.delivered[1].title).toBe('[Test] Morning brief');
    expect(state.delivered[1].body).toMatch(/would not be sent today/);
  });
});
