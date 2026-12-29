import { describe, expect, it } from 'vitest';
import { harvestCandidates, lotTax, markSellOrder, parseDate, summarise } from './india';
import { checkLots, lotsSchema, taxLotsFor, type PurchaseLot, lotsStaleMessage } from './lots';

const TODAY = parseDate('2026-12-11') as Date;
const holding = { id: 'h1', symbol: 'TCS', quantity: 15, avgPrice: 110, ltp: 120 };
const buy = (quantity: number, price: number, purchaseDate: string): PurchaseLot => ({ quantity, price, purchaseDate });
const lots = [buy(10, 100, '2024-01-10'), buy(5, 130, '2026-06-01')];
const taxed = (stored: PurchaseLot[], over: Partial<typeof holding> = {}) =>
  markSellOrder(taxLotsFor({ ...holding, ...over }, stored, null).map((l) => lotTax(l, TODAY)));

describe('checkLots', () => {
  it('accepts lots that add up to the holding', () => expect(checkLots(holding, lots)).toBe('ok'));
  it('tolerates a rounded average price', () => expect(checkLots({ quantity: 15, avgPrice: 110.5 }, lots)).toBe('ok'));
  it('says what does not add up', () => {
    expect(checkLots(holding, [])).toBe('none');
    expect(checkLots({ ...holding, quantity: 20 }, lots)).toBe('quantity_mismatch');
    expect(checkLots({ ...holding, avgPrice: 200 }, lots)).toBe('cost_mismatch');
  });
});

describe('taxLotsFor', () => {
  it('uses the lots, oldest first, each with its own id', () => {
    const rows = taxLotsFor(holding, [lots[1], lots[0]], '2020-01-01');
    expect(rows.map((r) => [r.lotId, r.quantity, r.avgPrice, r.purchaseDate])).toEqual([
      ['h1:0', 10, 100, '2024-01-10'],
      ['h1:1', 5, 130, '2026-06-01'],
    ]);
  });
  it('falls back to one lot with the holding date when there are none or they no longer match', () => {
    for (const stored of [[], [buy(3, 100, '2024-01-10')]]) {
      expect(taxLotsFor(holding, stored, '2025-05-05')).toEqual([
        { holdingId: 'h1', lotId: 'h1', symbol: 'TCS', quantity: 15, avgPrice: 110, ltp: 120, purchaseDate: '2025-05-05' },
      ]);
    }
  });
});

describe('shares bought before 1 February 2018', () => {
  it('are left out of the estimate and counted as such', () => {
    const rows = taxed([buy(10, 100, '2018-01-31'), buy(5, 130, '2018-02-01')]);
    expect(rows[0]).toMatchObject({ excluded: 'before_2018', gain: null, term: 'long' });
    expect(rows[1]).toMatchObject({ gain: -50 });
    expect(summarise(rows, 0, 0)).toMatchObject({ excludedLots: 1, unknownLots: 0 });
  });
});

describe('a loss behind older shares', () => {
  it('cannot be booked alone, so it is not offered for harvesting', () => {
    const rows = taxed(lots); // older lot gains, newer lot loses
    expect(rows[1]).toMatchObject({ gain: -50, behindOlder: true });
    expect(harvestCandidates(rows, 10_000, 0)).toEqual([]);
  });
  it('is offered when the losing lot is the oldest', () => {
    const rows = taxed([buy(5, 130, '2024-01-10'), buy(10, 100, '2026-06-01')]);
    expect(rows[0].behindOlder).toBeFalsy();
    expect(harvestCandidates(rows, 0, 10_000)).toHaveLength(1);
  });
});

describe('lotsSchema', () => {
  const schema = lotsSchema(TODAY);
  it('accepts an empty list, which goes back to one lot', () => expect(schema.safeParse({ lots: [] }).success).toBe(true));
  it('rejects future or impossible dates and non-positive figures', () => {
    for (const bad of [buy(1, 1, '2027-01-01'), buy(1, 1, '2026-02-30'), buy(0, 1, '2026-01-01'), buy(1, -1, '2026-01-01')]) {
      expect(schema.safeParse({ lots: [bad] }).success).toBe(false);
    }
    expect(schema.safeParse({ lots: Array(51).fill(lots[0]) }).success).toBe(false);
  });
});

describe('lotsStaleMessage', () => {
  it('says what happened to one holding and that the lots are kept', () => {
    expect(lotsStaleMessage(['TCS'])).toBe(
      'Check lots: the purchase lots saved for TCS no longer add up to the holding, so the Tax page counts it as one purchase. Your lots are kept.'
    );
  });
  it('names several holdings', () => {
    expect(lotsStaleMessage(['TCS', 'INFY'])).toContain('for TCS, INFY no longer add up to those holdings, so the Tax page counts each as one purchase.');
  });
});
