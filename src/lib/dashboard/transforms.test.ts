import { describe, expect, it } from 'vitest';
import { pivotFinancials, stripCitationMarkers, toCandleSeries, toRangeSeries } from './transforms';
import type { LineItemOut, PricePointOut } from './fundamentalsApi';

describe('stripCitationMarkers', () => {
  it('strips a single trailing citation marker', () => {
    expect(stripCitationMarkers('Founded in 1994.[1]')).toBe('Founded in 1994.');
  });

  it('strips multiple consecutive trailing markers', () => {
    expect(stripCitationMarkers('Founded in 1994.[1][2]')).toBe('Founded in 1994.');
  });

  it('strips a marker separated from the text by whitespace', () => {
    expect(stripCitationMarkers('Founded in 1994. [12]')).toBe('Founded in 1994.');
  });

  it('leaves text with no trailing marker unchanged', () => {
    expect(stripCitationMarkers('Founded in 1994.')).toBe('Founded in 1994.');
  });

  it('strips a bracketed number in the middle of the text too, collapsing the gap', () => {
    expect(stripCitationMarkers('It operates [1] branch nationwide.')).toBe(
      'It operates branch nationwide.'
    );
  });

  it('handles a real stranded mid-sentence marker (Federal Bank About text)', () => {
    expect(
      stripCitationMarkers('...foreign exchange business. [1] .It is the second-largest bank...')
    ).toBe('...foreign exchange business. .It is the second-largest bank...');
  });
});

function point(date: string, o: number | null, h: number | null, l: number | null, c: number | null): PricePointOut {
  return {
    trade_date: date,
    open: o === null ? null : String(o),
    high: h === null ? null : String(h),
    low: l === null ? null : String(l),
    close: c === null ? null : String(c),
    volume: null,
    source_tier: 'test',
  };
}

describe('toCandleSeries', () => {
  it('returns an empty series when there are no usable points', () => {
    expect(toCandleSeries([], '1y')).toEqual([]);
    expect(toCandleSeries([point('2026-01-01', null, null, null, null)], '1y')).toEqual([]);
  });

  it('reverses the newest-first API order into chronological candles', () => {
    const out = toCandleSeries(
      [point('2026-01-02', 11, 13, 10, 12), point('2026-01-01', 10, 12, 9, 11)],
      '1mo'
    );
    expect(out.map((c) => c.close)).toEqual([11, 12]);
    expect(out[0]).toMatchObject({ open: 10, high: 12, low: 9, close: 11 });
  });

  it('skips rows missing any OHLC field', () => {
    const out = toCandleSeries(
      [point('2026-01-02', 11, 13, 10, 12), point('2026-01-01', null, 12, 9, 11)],
      '1mo'
    );
    expect(out).toHaveLength(1);
  });

  it('aggregates dense series into at most maxCandles OHLC buckets', () => {
    const newestFirst = Array.from({ length: 100 }, (_, i) => {
      const day = 100 - i; // chronological day number, 1..100
      return point(`2026-01-${String((day % 28) + 1).padStart(2, '0')}`, day, day + 5, day - 5, day + 1);
    });
    const out = toCandleSeries(newestFirst, '1y', 10);
    expect(out).toHaveLength(10);
    // First bucket = chronological days 1..10: open of day 1, close of day 10,
    // extreme high/low across the bucket.
    expect(out[0]).toMatchObject({ open: 1, close: 11, high: 15, low: -4 });
    // Last bucket ends on the most recent close.
    expect(out[9].close).toBe(101);
  });
});

describe('toRangeSeries keeps the range extremes (#715)', () => {
  // Newest first, as the API sends it: one spike and one dip that even sampling would step over.
  const points = Array.from({ length: 250 }, (_, i) => ({
    trade_date: new Date(Date.UTC(2026, 0, 250 - i)).toISOString().slice(0, 10),
    close: i === 101 ? 900 : i === 152 ? 5 : 100 + (i % 7),
  })) as unknown as Parameters<typeof toRangeSeries>[0];

  it('plots the true high and low while staying a short series in date order', () => {
    const series = toRangeSeries(points, '1y');
    expect(Math.max(...series.v)).toBe(900);
    expect(Math.min(...series.v)).toBe(5);
    expect(series.v.indexOf(5)).toBeLessThan(series.v.indexOf(900));
    expect(series.v.length).toBeLessThanOrEqual(16);
    expect(series.v.at(-1)).toBe(100);
  });
});

describe('pivotFinancials with a period that is not 12 months', () => {
  const item = (period_end: string, period_type: string): LineItemOut => ({ label: 'Sales', period_end, period_type, value: '100' }) as LineItemOut;

  it('marks the column so it is not read as a full year', () => {
    const { cols } = pivotFinancials([item('2023-03-31', 'annual'), item('2024-03-31', 'irregular')]);
    expect(cols[1]).not.toContain('not 12m');
    expect(cols[2]).toMatch(/24 \(not 12m\)$/);
  });
});

describe('pivotFinancials with a quarter filed on the year end (#965)', () => {
  const item = (period_type: string, value: string): LineItemOut => ({ label: 'Sales', period_end: '2026-03-31', period_type, value }) as LineItemOut;

  it('shows the annual figure whichever row comes first', () => {
    expect(pivotFinancials([item('quarterly', '250'), item('annual', '1000')]).rows[0].cells).toEqual(['1,000']);
    expect(pivotFinancials([item('annual', '1000'), item('quarterly', '250')]).rows[0].cells).toEqual(['1,000']);
  });
});

describe('pivotFinancials with a date that has only part-year filings (#972)', () => {
  const item = (label: string, period_end: string, period_type: string): LineItemOut => ({ label, period_end, period_type, value: '100' }) as LineItemOut;
  const headers = (...items: LineItemOut[]) => pivotFinancials(items).cols.slice(1);

  it('marks a quarterly-only column, also when it ends in March', () => {
    const cols = headers(item('Sales', '2025-03-31', 'annual'), item('Sales', '2025-09-30', 'quarterly'), item('Sales', '2026-03-31', 'quarterly'));
    expect(cols[0]).not.toContain('(');
    expect(cols[1]).toMatch(/25 \(quarter\)$/);
    expect(cols[2]).toMatch(/26 \(quarter\)$/);
  });
  it('leaves a date with an annual row unmarked', () => {
    expect(headers(item('Sales', '2026-03-31', 'quarterly'), item('Net Profit', '2026-03-31', 'annual'))[0]).not.toContain('(');
  });
  it('marks a mix of quarterly and irregular rows as not 12 months', () => {
    expect(headers(item('Sales', '2025-09-30', 'quarterly'), item('Net Profit', '2025-09-30', 'irregular'))[0]).toMatch(/\(not 12m\)$/);
  });
});

describe('pivotFinancials year-end columns filed as quarterly (#972)', () => {
  const item = (period_end: string) => ({ label: 'Free Cash Flow', period_end, value: '10', period_type: 'quarterly' }) as LineItemOut;

  it('keeps a March cash flow or balance sheet as a year end, and marks other months', () => {
    for (const key of ['cash_flow', 'balance_sheet']) {
      expect(pivotFinancials([item('2025-09-30'), item('2026-03-31')], key).cols).toEqual(['', expect.stringContaining('(quarter)'), expect.not.stringContaining('(')]);
    }
  });

  it('still marks a March quarter of profit and loss', () => {
    expect(pivotFinancials([item('2026-03-31')], 'profit_and_loss').cols[1]).toContain('(quarter)');
  });
});

describe("pivotFinancials takes the year end from the company's annual periods (#1007)", () => {
  const item = (period_end: string, period_type = 'quarterly') => ({ label: 'Free Cash Flow', period_end, value: '10', period_type }) as LineItemOut;
  const marked = (header: string) => header.endsWith('(quarter)');
  const decemberYears = [item('2024-12-31', 'annual'), item('2025-12-31', 'annual')];

  it('marks March and not December for a December year end', () => {
    for (const key of ['cash_flow', 'balance_sheet']) {
      const { cols } = pivotFinancials([...decemberYears, item('2026-03-31')], key);
      expect(marked(cols[3])).toBe(true);
      expect(marked(pivotFinancials([item('2024-12-31', 'annual'), item('2025-12-31')], key).cols[2])).toBe(false);
    }
  });

  it("uses the profit and loss's years when the statement has only quarterly rows", () => {
    const { cols } = pivotFinancials([item('2025-12-31'), item('2026-03-31')], 'cash_flow', decemberYears);
    expect(cols.slice(1).map(marked)).toEqual([false, true]);
  });

  it('keeps March as the year end when there are no annual periods at all', () => {
    expect(marked(pivotFinancials([item('2026-03-31')], 'cash_flow', [item('2025-12-31')]).cols[1])).toBe(false);
  });

  it('follows a change of year end from December to March', () => {
    const years = [item('2022-12-31', 'annual'), item('2025-03-31', 'annual')];
    const { cols } = pivotFinancials([item('2024-03-31'), item('2026-03-31')], 'cash_flow', years);
    expect(cols.slice(1).map(marked)).toEqual([false, false]);
  });

  it('adds no column for the reference rows', () => {
    expect(pivotFinancials([item('2026-03-31')], 'cash_flow', decemberYears).cols).toHaveLength(2);
  });
});

describe('pivotFinancials after a year end moved by a long year (#1007)', () => {
  const item = (period_end: string, period_type: string, source_tier = 'tier3_screener') =>
    ({ label: 'Total Assets', period_end, period_type, source_tier, value: '10', unit: 'INR' }) as LineItemOut;

  it('marks the half year after an 18 month year that ended in March', () => {
    const cols = pivotFinancials([item('2026-09-30', 'quarterly')], 'balance_sheet', [item('2024-09-30', 'annual'), item('2026-03-31', 'irregular')]).cols;
    expect(cols[1]).toContain('(quarter)');
  });

  it('does not read a filed half year as a year end', () => {
    const cols = pivotFinancials([item('2026-09-30', 'quarterly')], 'balance_sheet', [item('2026-03-31', 'annual'), item('2026-09-30', 'irregular', 'tier1_nse_bse')]).cols;
    expect(cols[1]).toContain('(quarter)');
  });
});
