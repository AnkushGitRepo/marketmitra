import { describe, expect, it } from 'vitest';
import type { FinTable } from '@/lib/dashboard/transforms';
import { buildCharts, balanceStrip, isSparseRow, parseCell, rowTone, splitSparseRows, yoyPct } from './finSeries';

const table = (cols: string[], rows: Record<string, string[]>): FinTable => ({
  cols: ['Metric', ...cols],
  rows: Object.entries(rows).map(([label, cells]) => ({ label, cells })),
});

describe('parseCell', () => {
  it('reads formatted numbers, negatives and decimals', () => {
    expect(parseCell('1,234')).toBe(1234);
    expect(parseCell('-36')).toBe(-36);
    expect(parseCell('−36')).toBe(-36);
    expect(parseCell('7.67')).toBe(7.67);
    expect(parseCell('0')).toBe(0);
  });
  it('treats a dash, blank or text as missing, never as zero', () => {
    expect(parseCell('—')).toBeNull();
    expect(parseCell('')).toBeNull();
    expect(parseCell('n/a')).toBeNull();
  });
});

describe('yoyPct', () => {
  it('measures change against the size of the previous year, so a loss shrinking reads as an improvement', () => {
    expect(yoyPct(120, 100)).toBeCloseTo(20);
    expect(yoyPct(-50, -100)).toBeCloseTo(50);
  });
  it('is null when either year is missing or the base is zero', () => {
    expect(yoyPct(10, null)).toBeNull();
    expect(yoyPct(null, 10)).toBeNull();
    expect(yoyPct(10, 0)).toBeNull();
  });
});

describe('buildCharts', () => {
  const pl = table(['Mar 24', 'Mar 25', 'Mar 26'], {
    Sales: ['100', '—', '200'],
    'Operating Profit': ['10', '—', '40'],
    'OPM %': ['10', '—', '20'],
    'Net Profit': ['5', '8', '30'],
    'Revenue from Operations': ['—', '150', '—'],
  });

  it('builds the two P&L charts, keeping a missing year as a gap and never as zero', () => {
    const [bars, margins] = buildCharts('profit_and_loss', pl);
    expect(bars.layout).toBe('grouped');
    expect(bars.periods).toEqual(['Mar 24', 'Mar 25', 'Mar 26']);
    expect(bars.bars.map((s) => s.name)).toEqual(['Sales', 'Operating profit', 'Net profit']);
    expect(bars.bars[1].values).toEqual([10, null, 40]);
    expect(margins.unit).toBe('pct');
    expect(margins.zeroLine).toBe(true);
    expect(margins.lines.map((s) => s.name)).toEqual(['Operating margin', 'Net margin']);
    expect(margins.lines[1].values[2]).toBeCloseTo(15);
  });

  it('falls back to Revenue from Operations for a year the Sales row leaves blank', () => {
    const [bars, margins] = buildCharts('profit_and_loss', pl);
    expect(bars.bars[0].values).toEqual([100, 150, 200]);
    expect(margins.lines[1].values[1]).toBeCloseTo((8 / 150) * 100);
  });

  it('stacks the two sides of the balance sheet and treats equity as capital plus reserves', () => {
    const bs = table(['Mar 25', 'Mar 26'], {
      'Equity Capital': ['10', '10'],
      Reserves: ['90', '110'],
      Borrowings: ['20', '30'],
      'Other Liabilities': ['5', '6'],
      'Fixed Assets': ['40', '50'],
      CWIP: ['2', '0'],
      Investments: ['60', '70'],
      'Other Assets': ['23', '26'],
    });
    const [liab, assets] = buildCharts('balance_sheet', bs);
    expect(liab.layout).toBe('stacked');
    expect(liab.bars.map((s) => s.values)).toEqual([[100, 120], [20, 30], [5, 6]]);
    expect(assets.bars.map((s) => s.values)).toEqual([[42, 50], [60, 70], [23, 26]]);
  });

  it('draws operating, investing and financing cash flow as bars with free cash flow as a line', () => {
    const cf = table(['Mar 25', 'Mar 26'], {
      'Cash from Operating Activity': ['-183', '41'],
      'Cash from Investing Activity': ['492', '225'],
      'Cash from Financing Activity': ['-73', '-81'],
      'Free Cash Flow': ['-280', '-36'],
    });
    const [chart] = buildCharts('cash_flow', cf);
    expect(chart.bars).toHaveLength(3);
    expect(chart.lines[0]).toMatchObject({ name: 'Free cash flow', values: [-280, -36] });
    expect(chart.zeroLine).toBe(true);
  });

  it('returns no charts when the key rows are not in the data', () => {
    expect(buildCharts('profit_and_loss', table(['Mar 26'], { 'EPS in Rs': ['5'] }))).toEqual([]);
    expect(buildCharts('cash_flow', table([], {}))).toEqual([]);
  });
});

describe('balanceStrip', () => {
  it('shows debt to equity and the investments share of assets for the latest year', () => {
    const bs = table(['Mar 25', 'Mar 26'], {
      'Equity Capital': ['10', '10'],
      Reserves: ['90', '90'],
      Borrowings: ['20', '50'],
      Investments: ['60', '30'],
      'Total Assets': ['200', '100'],
    });
    expect(balanceStrip(bs)).toEqual([
      { label: 'Debt to equity', value: '0.50x' },
      { label: 'Investments share of assets', value: '30%' },
    ]);
  });
  it('is empty without the needed rows', () => {
    expect(balanceStrip(table(['Mar 26'], { Borrowings: ['5'] }))).toEqual([]);
  });
});

describe('table row helpers', () => {
  it('marks subtotal rows and negative cells', () => {
    expect(rowTone('Net Profit')).toBe('subtotal');
    expect(rowTone('Total Assets')).toBe('subtotal');
    expect(rowTone('Free Cash Flow')).toBe('subtotal');
    expect(rowTone('Borrowings')).toBeNull();
  });
  it('finds rows that hold a value for only one year', () => {
    expect(isSparseRow(['—', '—', '33.7', '—'])).toBe(true);
    expect(isSparseRow(['1', '2', '—', '4'])).toBe(false);
    expect(isSparseRow(['—', '—'])).toBe(false);
  });
  it('splits sparse rows from the rest only when the table has enough years', () => {
    const rows = [
      { label: 'Sales', cells: ['1', '2', '3', '4'] },
      { label: 'Tax Expense', cells: ['—', '—', '9', '—'] },
    ];
    expect(splitSparseRows(rows)).toEqual({ main: [rows[0]], sparse: [rows[1]] });
    const short = [{ label: 'Tax Expense', cells: ['9', '—'] }];
    expect(splitSparseRows(short)).toEqual({ main: short, sparse: [] });
  });
});
