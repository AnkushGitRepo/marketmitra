import { describe, expect, it } from 'vitest';
import type { PricePointOut } from './fundamentalsApi';
import { buildPortfolioSeries, historyGapNote } from './portfolioSeries';

function rows(...points: [string, number | null][]): PricePointOut[] {
  return points.map(([trade_date, close]) => ({ trade_date, close }) as unknown as PricePointOut);
}

const two = [
  { symbol: 'AAA', quantity: 2 },
  { symbol: 'BBB', quantity: 1 },
];

describe('buildPortfolioSeries', () => {
  it('sums quantity times close when every holding has every day', () => {
    const series = buildPortfolioSeries(
      two,
      [rows(['2026-01-02', 11], ['2026-01-01', 10]), rows(['2026-01-02', 101], ['2026-01-01', 100])],
      '1mo'
    );
    expect(series.v).toEqual([120, 123]);
    expect(series.d).toEqual(['2026-01-01', '2026-01-02']);
    expect(series.gaps).toBeUndefined();
  });

  it('names a holding with no prices and plots the others', () => {
    for (const empty of [null, [], rows(['2026-01-01', null])]) {
      const series = buildPortfolioSeries(two, [rows(['2026-01-01', 10]), empty], '1mo');
      expect(series.v).toEqual([20]);
      expect(series.gaps).toEqual({ missing: ['BBB'] });
    }
  });

  it('skips a day on which one holding has no close', () => {
    const series = buildPortfolioSeries(
      two,
      [
        rows(['2026-01-01', 10], ['2026-01-02', 11], ['2026-01-03', 12]),
        rows(['2026-01-01', 100], ['2026-01-02', null], ['2026-01-03', 102]),
      ],
      '1mo'
    );
    expect(series.d).toEqual(['2026-01-01', '2026-01-03']);
    expect(series.v).toEqual([120, 126]);
  });

  it('says from when the chart starts if a holding has a much shorter history', () => {
    const series = buildPortfolioSeries(
      two,
      [rows(['2025-01-01', 10], ['2026-01-01', 12]), rows(['2026-01-01', 100])],
      '5y'
    );
    expect(series.d).toEqual(['2026-01-01']);
    expect(series.gaps).toEqual({ missing: [], since: '2026-01-01', limitedBy: ['BBB'] });
  });

  it('says where the chart stops if the prices of a holding stopped early', () => {
    const series = buildPortfolioSeries(
      two,
      [rows(['2026-01-01', 10], ['2026-03-01', 12]), rows(['2026-01-01', 100])],
      '6mo'
    );
    expect(series.d).toEqual(['2026-01-01']);
    expect(series.gaps).toEqual({ missing: [], until: '2026-01-01', stoppedBy: ['BBB'] });
  });

  it('lists a symbol held twice only once', () => {
    const series = buildPortfolioSeries(
      [...two, { symbol: 'BBB', quantity: 3 }],
      [rows(['2026-01-01', 10]), null, null],
      '1mo'
    );
    expect(series.gaps?.missing).toEqual(['BBB']);
  });

  it('is empty, with every holding named, when nothing has prices', () => {
    const series = buildPortfolioSeries(two, [null, null], '1y');
    expect(series.v).toEqual([]);
    expect(series.gaps?.missing).toEqual(['AAA', 'BBB']);
  });
});

describe('historyGapNote', () => {
  it('is null without gaps', () => {
    expect(historyGapNote(undefined)).toBeNull();
  });

  it('names the left-out holdings', () => {
    expect(historyGapNote({ missing: ['BBB', 'CCC'] })).toBe(
      'Chart leaves out BBB, CCC: no price history was returned for this range.'
    );
  });

  it('explains an early end', () => {
    expect(historyGapNote({ missing: [], until: '2026-01-05', stoppedBy: ['BBB'] })).toBe(
      'Chart ends 5 Jan 2026: there are no later prices for BBB.'
    );
  });

  it('says what date outdated history runs to, instead of claiming there are no later prices (#1069)', () => {
    const gaps = { missing: [], until: '2026-01-05', stoppedBy: ['BBB'] };
    expect(historyGapNote({ ...gaps, outdated: { until: '2026-01-05', state: 'updating' } })).toBe(
      'Price history runs to 5 Jan 2026 and is being updated: reload in a minute to see the latest.'
    );
    expect(historyGapNote({ missing: [], outdated: { until: '2026-01-05', state: 'not-updated' } })).toBe(
      'Price history runs to 5 Jan 2026: newer prices could not be fetched just now.'
    );
    expect(historyGapNote({ missing: [], outdated: { until: '2026-01-05', state: 'waiting' } })).toBe(
      'Price history runs to 5 Jan 2026: newer prices have not been fetched yet. Open this page again later.'
    );
  });

  it('separates a history that did not load from one that does not exist', () => {
    expect(historyGapNote({ missing: ['BBB', 'CCC'], notLoaded: ['CCC'] })).toBe(
      'Chart leaves out BBB: no price history was returned for this range. Chart leaves out CCC: price history could not be loaded just now.'
    );
  });

  it('explains a late start', () => {
    expect(historyGapNote({ missing: [], since: '2026-01-05', limitedBy: ['BBB'] })).toBe(
      'Chart starts 5 Jan 2026: there are no earlier prices for BBB.'
    );
  });
});

describe('buildPortfolioSeries extremes (#715)', () => {
  it('keeps the highest and lowest day of a long range', () => {
    const days = Array.from({ length: 250 }, (_, i): [string, number] => [
      new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
      i === 101 ? 900 : i === 152 ? 5 : 100,
    ]);
    const series = buildPortfolioSeries([{ symbol: 'AAA', quantity: 2 }], [rows(...days)], '1y');
    expect(Math.max(...series.v)).toBe(1800);
    expect(Math.min(...series.v)).toBe(10);
    expect(series.d).toEqual([...(series.d ?? [])].sort());
  });
});
