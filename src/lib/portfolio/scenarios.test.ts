import { describe, expect, it } from 'vitest';
import { draftToLeg, legToDraft, scenarioInputSchema } from './scenarios';

const add = { kind: 'add', symbol: 'tcs', amount: 5000, sector: null, fromCash: true } as const;
const trim = { kind: 'trim', symbol: 'INFY', shares: 2 } as const;

describe('scenarioInputSchema', () => {
  it('accepts a named set of legs and upper-cases symbols', () => {
    const parsed = scenarioInputSchema.parse({ name: ' Less IT ', legs: [add, trim] });
    expect(parsed.name).toBe('Less IT');
    expect(parsed.legs[0]).toMatchObject({ symbol: 'TCS', fromCash: true });
  });

  it('rejects an empty name, no legs, too many legs and non-positive figures', () => {
    for (const bad of [
      { name: '', legs: [add] },
      { name: 'x', legs: [] },
      { name: 'x', legs: Array(7).fill(add) },
      { name: 'x', legs: [{ ...add, amount: 0 }] },
      { name: 'x', legs: [{ ...trim, shares: -1 }] },
      { name: 'x'.repeat(41), legs: [add] },
    ]) {
      expect(scenarioInputSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('legs and the form drafts', () => {
  it('round-trips both kinds', () => {
    for (const leg of [{ ...add, symbol: 'TCS' }, trim]) {
      expect(draftToLeg(legToDraft(leg, 1))).toEqual(leg);
    }
  });

  it('is null for a half-filled row, and reads commas in a figure', () => {
    const draft = legToDraft(add, 1);
    expect(draftToLeg({ ...draft, symbol: ' ' })).toBeNull();
    expect(draftToLeg({ ...draft, value: '' })).toBeNull();
    expect(draftToLeg({ ...draft, value: '1,50,000' })).toMatchObject({ amount: 150000 });
  });
});
