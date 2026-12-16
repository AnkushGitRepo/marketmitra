import { describe, expect, it } from 'vitest';
import { FUND_SECTOR, simulateWhatIf } from './rebalance';
import { draftToLeg, legToDraft, simulateInputSchema } from './scenarios';

const NAME = 'Parag Parikh Flexi Cap Fund - Direct Growth';
const holdings = [{ symbol: 'TCS', quantity: 10, avgPrice: 100, ltp: 100, sector: 'IT' }];

describe('a mutual fund as a what-if target (#421)', () => {
  const leg = { kind: 'add' as const, symbol: NAME, amount: 1000, sector: FUND_SECTOR };

  it('accepts a full scheme name', () => {
    expect(simulateInputSchema.safeParse({ legs: [leg] }).success).toBe(true);
  });

  it('shows it as its own slice, since its sectors are not known', () => {
    const after = simulateWhatIf(holdings as never, 0, [leg]).after;
    expect(after.sectors).toContainEqual({ name: FUND_SECTOR, pct: 50 });
  });

  it('survives saving and loading a scenario', () => {
    const draft = legToDraft(leg, 1);
    expect(draftToLeg(draft)).toMatchObject({ symbol: NAME, sector: FUND_SECTOR });
  });
});
