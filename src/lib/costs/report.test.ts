import { describe, expect, it } from 'vitest';
import { daysAgo, estimateRupees, sumUsage } from './report';

describe('cost report figures', () => {
  const totals = sumUsage([
    { day: '2026-12-16', userId: 'operator', metric: 'aiCall', calls: 2, inputTokens: 1_000_000, outputTokens: 500_000 },
    { day: '2026-12-15', userId: 'operator', metric: 'aiCall', calls: 1, inputTokens: 1_000_000, outputTokens: 0 },
  ]);

  it('adds up rows', () => {
    expect(totals).toEqual({ calls: 3, inputTokens: 2_000_000, outputTokens: 500_000 });
  });

  it('estimates rupees only when both rates are set', () => {
    expect(estimateRupees(totals, { inputPerMillion: 10, outputPerMillion: 40 })).toBe(40);
    expect(estimateRupees(totals, { inputPerMillion: 10, outputPerMillion: null })).toBeNull();
  });

  it('counts days back in UTC', () => {
    expect(daysAgo(29, new Date('2026-12-16T01:00:00Z'))).toBe('2026-11-17');
  });
});
