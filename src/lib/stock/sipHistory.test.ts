import { describe, expect, it } from 'vitest';
import { toDailyCloses } from './sipHistory';

describe('toDailyCloses', () => {
  it('filters invalid closes, deduplicates by date (last wins), and sorts oldest first', () => {
    const out = toDailyCloses([
      { date: new Date('2026-01-03T09:15:00Z'), close: 110 },
      { date: new Date('2026-01-01T09:15:00Z'), close: 100 },
      { date: new Date('2026-01-02T09:15:00Z'), close: null },
      { date: new Date('2026-01-02T09:15:00Z'), close: -5 },
      { date: new Date('2026-01-01T15:30:00Z'), close: 102 },
    ]);
    expect(out).toEqual([
      { date: '2026-01-01', close: 102 },
      { date: '2026-01-03', close: 110 },
    ]);
  });
});
