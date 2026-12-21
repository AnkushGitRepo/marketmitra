import { describe, expect, it } from 'vitest';
import { buildActivity } from './activity';
import type { RosterAnalyst } from './desk';
import type { JournalEntry } from './types';

const NOW = new Date('2026-11-11T12:00:00Z');
const entry = (over: Partial<JournalEntry> = {}): JournalEntry => ({ id: 'e', symbol: 'X', ts: '2026-11-11T06:00:00Z', kind: 'earnings', title: 'Profit fell', body: null, impact: null, alert: 'medium', ...over });
const analyst = (symbol: string, over: Partial<RosterAnalyst> = {}): RosterAnalyst => ({
  symbol, source: 'holding', status: 'active', statusNote: null, hasDossier: true, summary: null, createdAt: '2026-11-01T00:00:00Z', lastCheckedAt: null, latest: null, eventCount: 0, quote: null, recent: [], weightPct: null, breaches: [], ...over,
});

describe('buildActivity', () => {
  it('lists journal entries and quiet checks, newest first', () => {
    const roster = [analyst('ACC', { recent: [entry()], lastCheckedAt: '2026-11-11T07:00:00Z' }), analyst('IGL', { lastCheckedAt: '2026-11-11T08:00:00Z' })];
    expect(buildActivity(roster, NOW).map((i) => [i.symbol, i.kind])).toEqual([['IGL', 'checked'], ['ACC', 'checked'], ['ACC', 'event']]);
  });
  it('does not say "nothing material" when the last check is the one that logged an entry', () => {
    const roster = [analyst('ACC', { recent: [entry({ ts: '2026-11-11T07:00:00Z' })], lastCheckedAt: '2026-11-11T07:00:00Z' })];
    expect(buildActivity(roster, NOW).map((i) => i.kind)).toEqual(['event']);
  });
  it('skips checks older than a day and analysts that are not active', () => {
    const roster = [analyst('OLD', { lastCheckedAt: '2026-11-09T07:00:00Z' }), analyst('OFF', { status: 'paused', lastCheckedAt: '2026-11-11T07:00:00Z' })];
    expect(buildActivity(roster, NOW)).toEqual([]);
  });
  it('keeps at most ten lines', () => {
    const roster = Array.from({ length: 14 }, (_, i) => analyst(`S${i}`, { lastCheckedAt: `2026-11-11T0${(i % 9) + 1}:00:00Z` }));
    expect(buildActivity(roster, NOW)).toHaveLength(10);
  });
});

describe('buildActivity with stored records (#612)', () => {
  const rec = (over = {}) => ({ id: 'r', symbol: 'ACC', ts: '2026-11-11T07:30:00Z', action: 'web_search' as const, summary: 'Searched the web for: Profit fell', callsUsed: 3, ...over });
  it('lists what the analyst recorded, and drops the derived "checked" line for that analyst', () => {
    const roster = [analyst('ACC', { lastCheckedAt: '2026-11-11T08:00:00Z' }), analyst('IGL', { lastCheckedAt: '2026-11-11T06:00:00Z' })];
    const items = buildActivity(roster, NOW, [rec()]);
    expect(items.map((i) => [i.symbol, i.kind])).toEqual([['ACC', 'web_search'], ['IGL', 'checked']]);
    expect(items[0].text).toBe('Searched the web for: Profit fell');
  });
  it('ignores records older than a day', () => {
    expect(buildActivity([], NOW, [rec({ ts: '2026-11-09T07:30:00Z' })])).toEqual([]);
  });
});
