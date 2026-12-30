import { describe, expect, it } from 'vitest';
import type { FinTable } from '@/lib/dashboard/transforms';
import { annualColumns, buildCharts, isNextYear, missingYears, isSparseRow, parseCell, rowTone, splitSparseRows, statementStrip, toPercentMix, yoyPct } from './finSeries';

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

const seq = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => String(f(i)));
const YEARS = ['Mar 18', 'Mar 19', 'Mar 20', 'Mar 21', 'Mar 22', 'Mar 23', 'Mar 24', 'Mar 25', 'Mar 26'];

describe('annualColumns', () => {
  it('keeps the year-end month the statement mostly uses and names what it leaves out', () => {
    const cols = ['Mar 23', 'Mar 24', 'Dec 24', 'Mar 25', 'Sept 26'];
    expect(annualColumns(cols)).toEqual({ keep: [0, 1, 3], dropped: ['Dec 24', 'Sept 26'] });
  });
  it('keeps everything when the columns agree', () => {
    expect(annualColumns(['Mar 25', 'Mar 26']).dropped).toEqual([]);
  });
});

describe('buildCharts: profit and loss', () => {
  const pl = table([...YEARS.slice(0, 7), 'Dec 24', 'Mar 25', 'Mar 26'], {
    Sales: ['100', '110', '120', '130', '140', '150', '200', '999', '—', '300'],
    'Operating Profit': ['-10', '-5', '0', '5', '10', '20', '30', '1', '40', '60'],
    'OPM %': ['-10', '-5', '0', '4', '7', '13', '15', '0', '20', '20'],
    'Net Profit': ['-8', '-4', '1', '4', '9', '15', '25', '1', '30', '50'],
    'Revenue from Operations': ['—', '—', '—', '—', '—', '—', '—', '—', '150', '—'],
  });

  it('builds a sales chart with a growth line, a diverging profit chart and a margins chart', () => {
    const { charts } = buildCharts('profit_and_loss', pl, 'all');
    expect(charts.map((c) => c.id)).toEqual(['pl-sales', 'pl-profit', 'pl-margins']);
    const [sales, profit, margins] = charts;
    expect(sales.bars.map((s) => s.name)).toEqual(['Sales']);
    expect(sales.lines[0]).toMatchObject({ name: 'Sales growth', axis: 'right', unit: 'pct' });
    expect(profit.bars.map((s) => s.name)).toEqual(['Operating profit', 'Net profit']);
    expect(profit.bars.every((s) => s.negativeColor)).toBe(true);
    expect(margins.lines.map((s) => s.name)).toEqual(['Operating margin', 'Net margin']);
    expect(margins.zeroLine).toBe(true);
  });

  it('leaves the half-year column out of every chart and says so', () => {
    const { charts, note } = buildCharts('profit_and_loss', pl, 'all');
    expect(charts[0].periods).not.toContain('Dec 24');
    expect(charts[0].periods).toHaveLength(9);
    expect(note).toContain('Dec 24');
  });

  it('keeps a year the table shows as a dash as a gap, with no Revenue from Operations stand-in', () => {
    const { charts } = buildCharts('profit_and_loss', pl, 'all');
    expect(charts[0].bars[0].values[7]).toBeNull();
    expect(charts[0].lines[0].values[7]).toBeNull();
    expect(charts[0].lines[0].values[8]).toBeNull();
  });

  it('works out growth from the year before, even for the first year on screen', () => {
    const { charts } = buildCharts('profit_and_loss', pl, 5);
    expect(charts[0].periods).toHaveLength(5);
    expect(charts[0].bars[0].prev).toBe(130);
    expect(charts[0].lines[0].values[0]).toBeCloseTo((140 / 130 - 1) * 100);
  });

  it('applies the window to the margins so one early year cannot flatten the rest', () => {
    const [, , margins] = buildCharts('profit_and_loss', pl, 5).charts;
    expect(Math.min(...margins.lines[0].values.filter((v): v is number => v !== null))).toBeGreaterThanOrEqual(0);
  });
});

describe('buildCharts: balance sheet and cash flow', () => {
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
  it('stacks both sides, treating equity as capital plus reserves', () => {
    const [liab, assets] = buildCharts('balance_sheet', bs, 'all').charts;
    expect(liab.layout).toBe('stacked');
    expect(liab.bars.map((s) => s.values)).toEqual([[100, 120], [20, 30], [5, 6]]);
    expect(assets.bars.map((s) => s.values)).toEqual([[42, 50], [60, 70], [23, 26]]);
    expect(liab.bars.find((s) => s.name === 'Borrowings')?.better).toBe('down');
  });
  it('turns stacked rupee bars into each part s share of its column', () => {
    const [liab] = buildCharts('balance_sheet', bs, 'all').charts;
    const mix = toPercentMix(liab);
    expect(mix.unit).toBe('pct');
    expect(mix.bars[0].values[0]).toBeCloseTo((100 / 125) * 100);
    const column = mix.bars.map((s) => s.values[1] ?? 0).reduce((a, b) => a + b, 0);
    expect(column).toBeCloseTo(100);
  });
  it('draws cash flow with signed operating bars and free cash flow as a line', () => {
    const cf = table(['Mar 25', 'Mar 26'], {
      'Cash from Operating Activity': ['-183', '41'],
      'Cash from Investing Activity': ['492', '225'],
      'Cash from Financing Activity': ['-73', '-81'],
      'Free Cash Flow': ['-280', '-36'],
    });
    const [chart] = buildCharts('cash_flow', cf, 'all').charts;
    expect(chart.bars[0]).toMatchObject({ name: 'Operating', negativeColor: expect.any(String) });
    expect(chart.bars[1].negativeColor).toBeUndefined();
    expect(chart.lines[0]).toMatchObject({ name: 'Free cash flow', values: [-280, -36] });
  });
  it('returns no charts when the key rows are missing', () => {
    expect(buildCharts('profit_and_loss', table(['Mar 26'], { 'EPS in Rs': ['5'] }), 'all').charts).toEqual([]);
    expect(buildCharts('cash_flow', table([], {}), 'all').charts).toEqual([]);
  });
});

describe('statementStrip', () => {
  it('summarises the P&L: five-year sales growth, latest margin and profit status', () => {
    const pl = table(YEARS, {
      Sales: seq(9, (i) => 100 * 1.1 ** i).map((v) => String(Math.round(Number(v)))),
      'OPM %': seq(9, () => 12),
      'Net Profit': ['-8', '-4', '-1', '-2', '3', '5', '9', '15', '25'],
    });
    const items = statementStrip('profit_and_loss', pl);
    expect(items.map((i) => i.label)).toEqual(['5-year sales growth (CAGR)', 'Latest operating margin', 'Profit status']);
    expect(items[0].value).toMatch(/^10\.\d%$/);
    expect(items[1].value).toBe('12.0%');
    expect(items[2].value).toBe('Profitable since Mar 22');
  });
  it('says loss-making when the latest year is a loss', () => {
    const pl = table(['Mar 25', 'Mar 26'], { 'Net Profit': ['5', '-2'] });
    expect(statementStrip('profit_and_loss', pl).map((i) => i.value)).toEqual(['Loss-making']);
  });
  it('summarises cash flow with the latest free cash flow and CFO to EBITDA', () => {
    const cf = table(['Mar 25', 'Mar 26'], { 'Free Cash Flow': ['-280', '-36'], 'CFO/EBITDA': ['-71', '15'] });
    expect(statementStrip('cash_flow', cf)).toEqual([
      { label: 'Latest free cash flow', value: '−₹36 Cr' },
      { label: 'Operating cash flow to EBITDA', value: '15%' },
    ]);
  });
  it('shows debt to equity and the investments share on the balance sheet, using full years only', () => {
    const bs = table(['Mar 25', 'Mar 26', 'Sept 26'], {
      'Equity Capital': ['10', '10', '10'],
      Reserves: ['90', '90', '0'],
      Borrowings: ['20', '50', '999'],
      Investments: ['60', '30', '1'],
      'Total Assets': ['200', '100', '1'],
    });
    expect(statementStrip('balance_sheet', bs)).toEqual([
      { label: 'Debt to equity', value: '0.50x' },
      { label: 'Investments share of assets', value: '30%' },
    ]);
  });
  it('is empty without the needed rows', () => {
    expect(statementStrip('balance_sheet', table(['Mar 26'], { Borrowings: ['5'] }))).toEqual([]);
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

describe('missingYears', () => {
  it('names a skipped financial year between two plotted ones', () => {
    expect(missingYears(['Mar 15', 'Mar 16', 'Mar 18', 'Mar 19'])).toEqual(['Mar 17']);
    expect(missingYears(['Mar 21', 'Mar 22', 'Mar 23'])).toEqual([]);
    expect(missingYears(['Mar 20', 'Mar 23'])).toEqual(['Mar 21', 'Mar 22']);
  });
  it('is quiet when a label has no year to read', () => {
    expect(missingYears(['TTM', 'Mar 26'])).toEqual([]);
  });
});

describe('buildCharts: gaps and labels', () => {
  const gappy = table(['Mar 16', 'Mar 18', 'Mar 19'], { Sales: ['10', '12', '14'], 'Operating Profit': ['1', '2', '3'], 'Net Profit': ['1', '1', '2'], 'OPM %': ['10%', '16%', '21%'] });
  it('says which year is missing from the data inside the plotted range', () => {
    expect(buildCharts('profit_and_loss', gappy, 'all').note).toContain('Mar 17');
  });
  it('does not mention a gap that falls outside the window', () => {
    expect(buildCharts('profit_and_loss', gappy, 2).note).toBeNull();
  });
  const bs = table(['Mar 25', 'Mar 26'], { 'Equity Capital': ['10', '10'], Reserves: ['90', '110'], Borrowings: ['20', '30'], 'Other Liabilities': ['5', '6'], 'Fixed Assets': ['40', '50'], CWIP: ['2', '0'], Investments: ['60', '70'], 'Other Assets': ['23', '26'] });
  it('labels fixed assets as including work in progress and names the asset chart plainly', () => {
    const [, assets] = buildCharts('balance_sheet', bs, 'all').charts;
    expect(assets.title).toBe('Asset mix (₹ crore)');
    expect(assets.bars[0].name).toBe('Fixed assets incl. CWIP');
  });
});

describe('year-on-year across a gap', () => {
  it('only treats the next financial year as the year before', () => {
    expect(isNextYear('Mar 16', 'Mar 17')).toBe(true);
    expect(isNextYear('Mar 16', 'Mar 18')).toBe(false);
    expect(isNextYear('TTM', 'Mar 18')).toBe(true);
  });
  it('leaves the growth line empty for the year that follows a gap', () => {
    const gappy = table(['Mar 16', 'Mar 18', 'Mar 19'], { Sales: ['10', '20', '30'] });
    const growth = buildCharts('profit_and_loss', gappy, 'all').charts[0].lines[0].values;
    expect(growth).toEqual([null, null, 50]);
  });
});

describe('a column marked as not 12 months', () => {
  const pl = table(['Mar 23', 'Mar 24 (not 12m)', 'Mar 25'], { Sales: ['100', '130', '120'] });

  it('is left out of the year columns even though it ends in the same month', () => {
    expect(annualColumns(pl.cols.slice(1))).toEqual({ keep: [0, 2], dropped: ['Mar 24 (not 12m)'] });
  });
  it('is not also reported as a year with no figures', () => {
    expect(buildCharts('profit_and_loss', pl, 'all').note).not.toContain('No figures for');
  });
});

describe('5-year sales growth needs a true five-year span (#955)', () => {
  const cagrOf = (cols: string[]) =>
    statementStrip('profit_and_loss', table(cols, { Sales: cols.map((_, i) => String(100 + i * 10)) })).find((i) => i.label.startsWith('5-year'))?.value;

  it('is given when the first and last columns are five years apart', () => {
    expect(cagrOf(['Mar 20', 'Mar 21', 'Mar 22', 'Mar 23', 'Mar 24', 'Mar 25'])).toBe('8.4%');
  });
  it('is left out when a year is missing, so the columns span six years', () => {
    expect(cagrOf(['Mar 19', 'Mar 20', 'Mar 22', 'Mar 23', 'Mar 24', 'Mar 25'])).toBeUndefined();
  });
  it('is left out when an irregular year leaves a hole', () => {
    expect(cagrOf(['Mar 19', 'Mar 20', 'Mar 21 (not 12m)', 'Mar 22', 'Mar 23', 'Mar 24', 'Mar 25'])).toBeUndefined();
  });
});

describe('a column marked as a quarter (#972)', () => {
  const pl = table(['Mar 24', 'Mar 25', 'Jun 25 (quarter)', 'Sep 25 (quarter)', 'Dec 25 (quarter)', 'Mar 26 (quarter)'], { Sales: ['100', '120', '30', '31', '32', '33'] });

  it('is left out of the year columns, and does not decide the year-end month', () => {
    expect(annualColumns(pl.cols.slice(1)).keep).toEqual([0, 1]);
  });
  it('is named as left out and not also as a year with no figures', () => {
    const { note } = buildCharts('profit_and_loss', pl, 'all');
    expect(note).toContain('Mar 26 (quarter)');
    expect(note).not.toContain('No figures for');
  });
});

describe('interim balance sheet columns (#972)', () => {
  const sheet = table(['Mar 25', 'Mar 26', 'Sep 26 (quarter)'], { 'Equity Capital': ['10', '10', '10'], Reserves: ['90', '90', '190'], Borrowings: ['20', '50', '400'], 'Total Assets': ['200', '250', '900'] });

  it('are not charted as years', () => {
    expect(buildCharts('balance_sheet', sheet, 'all').charts[0].periods).toEqual(['Mar 25', 'Mar 26']);
  });
  it('are not the latest full year of the summary', () => {
    expect(statementStrip('balance_sheet', sheet).find((i) => i.label === 'Debt to equity')?.value).toBe('0.50x');
  });
});
