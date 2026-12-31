import { describe, expect, it } from 'vitest';
import { blocksToMarkdown } from '../blocksMarkdown';
import type { CompareCompany } from './analysis';
import { matrixBlocks, trajectoryBlocks, valuationBlocks, verdictBlocks } from './blocks';
import { companyFacts } from './tasks';

const annual = (sales: number[]) => sales.map((s, i) => ({ periodEnd: `${2022 + i}-03-31`, sales: s, operatingProfit: s / 5 }));
const co = (symbol: string, over: Partial<CompareCompany> = {}): CompareCompany => ({
  symbol, name: symbol, sector: 'Telecom', industry: 'Telecom Services', marketCap: 100_000, pe: 25, pb: 3, roce: 12, roe: 10, debtToEquity: 0.8, dividendYield: 0.5, salesCagr3y: 10, profitCagr3y: 15, annual: annual([100, 112, 125, 140, 157]), ...over,
});
const set = [co('JPL', { marketCap: 1_250_000, pe: 43.4, roce: 12.1, debtToEquity: 0.2 }), co('BHARTI', { marketCap: 1_310_000, pe: 39.7, roce: 17.6, debtToEquity: 1.8 }), co('IDEA', { marketCap: 122_000, pe: -3, pb: -2, roce: -1.7, debtToEquity: -4.6, profitCagr3y: null })];

describe('verdictBlocks', () => {
  it('shows four category cards and names a negative net worth beside balance-sheet safety', () => {
    const grid = verdictBlocks(set)[0] as Extract<ReturnType<typeof verdictBlocks>[number], { type: 'kpi_grid' }>;
    expect(grid.items.map((i) => i.label)).toEqual(['Scale', 'Profitability and ROCE', 'Balance-sheet safety', 'Growth momentum']);
    expect(grid.items[0].value).toBe('BHARTI');
    expect(grid.items[2].value).toBe('JPL');
    expect(grid.items[2].note).toContain('Negative net worth: IDEA');
  });
  it('builds nothing for fewer than two companies', () => {
    expect(verdictBlocks([co('A')])).toEqual([]);
  });
});

describe('trajectoryBlocks', () => {
  it('has three metric views sharing one axis, with the projection labelled', () => {
    const b = trajectoryBlocks(set)[0] as Extract<ReturnType<typeof trajectoryBlocks>[number], { type: 'trajectory_chart' }>;
    expect(b.views.map((v) => v.key)).toEqual(['sales', 'operatingProfit', 'indexed']);
    expect(b.labels.at(-1)).toBe('FY29E');
    expect(b.views.every((v) => v.series.every((s) => s.values.length === b.labels.length))).toBe(true);
    expect(b.note).toMatch(/not an analyst forecast/);
  });
  it('names the companies whose other year ends are not drawn (#745)', () => {
    const rows = [...annual([100, 112, 125, 140]), { periodEnd: '2023-12-31', sales: 90, operatingProfit: 9 }];
    const b = trajectoryBlocks([co('NEST', { annual: rows }), co('TCS')])[0] as Extract<ReturnType<typeof trajectoryBlocks>[number], { type: 'trajectory_chart' }>;
    expect(b.note).toContain('not drawn: NEST');
    expect((trajectoryBlocks(set)[0] as typeof b).note).not.toContain('not drawn');
  });
  it('reads as tables in a text export', () => {
    expect(blocksToMarkdown(trajectoryBlocks(set))).toMatch(/Revenue \(₹ crore\)[\s\S]*FY27E/);
  });
});

describe('matrixBlocks', () => {
  const t = matrixBlocks(set)[0] as Extract<ReturnType<typeof matrixBlocks>[number], { type: 'data_table' }>;
  it('has a column per company', () => {
    expect(t.columns.map((c) => c.key)).toEqual(['measure', 'JPL', 'BHARTI', 'IDEA']);
    expect(t.rows[1]).toMatchObject({ measure: 'P/E', JPL: '43.40x', IDEA: 'n/m' });
  });
  it('marks the best of each row, never a negative-net-worth debt ratio, and does not rank P/E', () => {
    const at = (measure: string) => t.highlights?.find((h) => t.rows[h.row].measure === measure)?.column;
    expect(at('ROCE')).toBe('BHARTI');
    expect(at('P/E')).toBeUndefined(); // a lower multiple is not "better" in itself
    expect(at('Debt / equity')).toBe('JPL');
    expect(at('Market cap')).toBeUndefined();
  });
});

describe('a debt-free company (#905)', () => {
  const marked = (debts: readonly number[]) => {
    const table = matrixBlocks(debts.map((debtToEquity, i) => co(`C${i}`, { debtToEquity })))[0] as Extract<ReturnType<typeof matrixBlocks>[number], { type: 'data_table' }>;
    const row = table.rows.findIndex((r) => r.measure === 'Debt / equity');
    return table.highlights?.filter((h) => h.row === row).map((h) => h.column);
  };

  it('is marked best on debt / equity, every one of them when there are several', () => {
    expect(marked([0.4, 0])).toEqual(['C1']);
    expect(marked([0, 0.4, 0])).toEqual(['C0', 'C2']);
  });
});

describe('valuationBlocks', () => {
  it('divides P/E by growth only where both are positive', () => {
    const t = valuationBlocks(set).find((b) => b.type === 'data_table') as Extract<ReturnType<typeof valuationBlocks>[number], { type: 'data_table' }>;
    expect(t.rows[0].ratio).toBeCloseTo(2.89, 1);
    expect(t.rows[2].ratio).toBeNull();
  });
});

describe('compare report with negative net worth', () => {
  const companies = [co('A', { debtToEquity: 0.8 }), co('B', { debtToEquity: 1.8 }), co('ZERO', { debtToEquity: 0, pb: -2 }), co('NONE', { debtToEquity: null, pb: null, bookValue: -1 })];

  it('says so in the table and never marks it as lowest debt', () => {
    const table = matrixBlocks(companies)[0] as Extract<ReturnType<typeof matrixBlocks>[number], { type: 'data_table' }>;
    const row = table.rows.findIndex((r) => r.measure === 'Debt / equity');
    expect(table.rows[row]).toMatchObject({ ZERO: 'Negative net worth', NONE: 'Negative net worth' });
    expect(table.highlights?.find((h) => h.row === row)?.column).toBe('A');
  });
  it('tells the model what it means instead of giving the figure', () => {
    const lines = companyFacts(companies)[0].body.split('\n');
    for (const line of lines.slice(2)) expect(line).toContain('debt/equity not meaningful (net worth is negative)');
    expect(lines[0]).not.toContain('not meaningful');
  });
});
