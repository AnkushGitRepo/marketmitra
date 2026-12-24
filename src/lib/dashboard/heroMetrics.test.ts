import { describe, expect, it } from 'vitest';
import { computeHero } from './heroMetrics';

describe('computeHero total return', () => {
  it('is value minus invested when everything is priced', () => {
    const m = computeHero({ totalValue: 1200, invested: 1000, todayChange: 0 });
    expect(m.total.amount).toBe(200);
    expect(m.total.pct).toBe(20);
  });

  it('measures return only over the priced holdings, so one missing quote is not shown as a loss of its whole cost', () => {
    // value 1200 covers a holding that cost 1000; a second holding that cost 800 has no price right now.
    const m = computeHero({ totalValue: 1200, invested: 1800, investedPriced: 1000, todayChange: 0 });
    expect(m.total.amount).toBe(200);
    expect(m.total.pct).toBe(20);
    expect(m.total.tone).toBe('gain');
  });

  it('falls back to invested when the caller does not know which part is priced', () => {
    const m = computeHero({ totalValue: 900, invested: 1000, todayChange: 0 });
    expect(m.total.amount).toBe(-100);
  });

  it('measures today against yesterday\'s close', () => {
    const m = computeHero({ totalValue: 1100, invested: 1000, todayChange: 100 });
    expect(m.today.pct).toBe(10);
  });
});
