// Turns the formatted financial statement tables into chart series and row styling hints (#636). Pure: no clock, no network.

import type { FinTable } from '@/lib/dashboard/transforms';

export type StatementKind = 'profit_and_loss' | 'balance_sheet' | 'cash_flow';
export type ChartUnit = 'cr' | 'pct';
export type ChartLayout = 'grouped' | 'stacked' | 'lines';

export interface ChartSeries {
  readonly name: string;
  /** A CSS colour (a design token). Series are also told apart by the legend and tooltip, never by hue alone. */
  readonly color: string;
  /** One value per period; null where the data has none, drawn as a gap and never as zero. */
  readonly values: ReadonlyArray<number | null>;
}

export interface ChartSpec {
  readonly id: string;
  readonly title: string;
  readonly unit: ChartUnit;
  readonly layout: ChartLayout;
  readonly periods: readonly string[];
  readonly bars: readonly ChartSeries[];
  readonly lines: readonly ChartSeries[];
  readonly zeroLine: boolean;
}

export interface StripItem {
  readonly label: string;
  readonly value: string;
}

type Values = ReadonlyArray<number | null>;

const SPARSE_MIN_PERIODS = 4;
const MAX_SPARSE_FILLED = 1;
const SUBTOTAL_ROWS: ReadonlySet<string> = new Set(['Net Profit', 'Total Assets', 'Total Liabilities', 'Free Cash Flow']);

/** "1,234" -> 1234, "−36" -> -36. A dash, blank or text is missing (null), never zero. */
export function parseCell(cell: string): number | null {
  const cleaned = cell.replace(/,/g, '').replace(/−/g, '-').trim();
  if (cleaned === '' || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

/** Change against the size of the earlier year, so a loss that shrinks reads as an improvement. Null when either year is missing or the base is 0. */
export function yoyPct(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

const periodsOf = (table: FinTable): string[] => table.cols.slice(1);

function rowValues(table: FinTable, label: string): Values | null {
  const row = table.rows.find((r) => r.label === label);
  return row ? row.cells.map(parseCell) : null;
}

const sumOf = (parts: ReadonlyArray<Values | null>, length: number): Values =>
  Array.from({ length }, (_, i) => {
    const present = parts.map((p) => p?.[i] ?? null).filter((v): v is number => v !== null);
    return present.length === 0 ? null : present.reduce((a, b) => a + b, 0);
  });

const hasData = (values: Values | null): values is Values => values !== null && values.some((v) => v !== null);

function profitAndLoss(table: FinTable): ChartSpec[] {
  const periods = periodsOf(table);
  const sales = rowValues(table, 'Sales');
  const fallback = rowValues(table, 'Revenue from Operations');
  // Newer filings report revenue under another label, so a year the Sales row leaves blank takes it from there.
  const revenue: Values = periods.map((_, i) => sales?.[i] ?? fallback?.[i] ?? null);
  const operating = rowValues(table, 'Operating Profit');
  const net = rowValues(table, 'Net Profit');
  const opm = rowValues(table, 'OPM %');
  const bars: ChartSeries[] = [
    { name: 'Sales', color: 'var(--app-text-muted)', values: revenue },
    { name: 'Operating profit', color: 'var(--app-teal)', values: operating ?? [] },
    { name: 'Net profit', color: 'var(--app-teal-strong)', values: net ?? [] },
  ].filter((s) => hasData(s.values));
  if (bars.length === 0) return [];
  const netMargin: Values = periods.map((_, i) => {
    const n = net?.[i] ?? null;
    const r = revenue[i];
    return n === null || r === null || r <= 0 ? null : (n / r) * 100;
  });
  const lines: ChartSeries[] = [
    { name: 'Operating margin', color: 'var(--app-teal)', values: opm ?? [] },
    { name: 'Net margin', color: 'var(--app-teal-strong)', values: netMargin },
  ].filter((s) => hasData(s.values));
  const charts: ChartSpec[] = [{ id: 'pl-amounts', title: 'Sales, operating profit and net profit (₹ crore)', unit: 'cr', layout: 'grouped', periods, bars, lines: [], zeroLine: true }];
  if (lines.length > 0) charts.push({ id: 'pl-margins', title: 'Margins (% of sales)', unit: 'pct', layout: 'lines', periods, bars: [], lines, zeroLine: true });
  return charts;
}

function balanceSheet(table: FinTable): ChartSpec[] {
  const periods = periodsOf(table);
  const n = periods.length;
  const get = (label: string) => rowValues(table, label);
  const liabilities: ChartSeries[] = [
    { name: 'Equity and reserves', color: 'var(--app-teal-strong)', values: sumOf([get('Equity Capital'), get('Reserves')], n) },
    { name: 'Borrowings', color: 'var(--app-loss-soft)', values: get('Borrowings') ?? [] },
    { name: 'Other liabilities', color: 'var(--app-border-control)', values: get('Other Liabilities') ?? [] },
  ].filter((s) => hasData(s.values));
  const assets: ChartSeries[] = [
    { name: 'Fixed assets', color: 'var(--app-text-muted)', values: sumOf([get('Fixed Assets'), get('CWIP')], n) },
    { name: 'Investments', color: 'var(--app-teal)', values: get('Investments') ?? [] },
    { name: 'Other assets', color: 'var(--app-border-control)', values: get('Other Assets') ?? [] },
  ].filter((s) => hasData(s.values));
  const charts: ChartSpec[] = [];
  if (liabilities.length > 0) charts.push({ id: 'bs-liabilities', title: 'Liabilities and equity (₹ crore)', unit: 'cr', layout: 'stacked', periods, bars: liabilities, lines: [], zeroLine: false });
  if (assets.length > 0) charts.push({ id: 'bs-assets', title: 'What the money is in (₹ crore)', unit: 'cr', layout: 'stacked', periods, bars: assets, lines: [], zeroLine: false });
  return charts;
}

function cashFlow(table: FinTable): ChartSpec[] {
  const periods = periodsOf(table);
  const bars: ChartSeries[] = [
    { name: 'Operating', color: 'var(--app-teal-strong)', values: rowValues(table, 'Cash from Operating Activity') ?? [] },
    { name: 'Investing', color: 'var(--app-teal)', values: rowValues(table, 'Cash from Investing Activity') ?? [] },
    { name: 'Financing', color: 'var(--app-text-muted)', values: rowValues(table, 'Cash from Financing Activity') ?? [] },
  ].filter((s) => hasData(s.values));
  if (bars.length === 0) return [];
  const fcf = rowValues(table, 'Free Cash Flow');
  const lines: ChartSeries[] = hasData(fcf) ? [{ name: 'Free cash flow', color: 'var(--app-ink)', values: fcf }] : [];
  return [{ id: 'cf', title: 'Cash flow by activity and free cash flow (₹ crore)', unit: 'cr', layout: 'grouped', periods, bars, lines, zeroLine: true }];
}

/** The charts for one statement; empty when the key rows are not in the data. */
export function buildCharts(statement: StatementKind, table: FinTable): ChartSpec[] {
  if (periodsOf(table).length === 0) return [];
  if (statement === 'profit_and_loss') return profitAndLoss(table);
  if (statement === 'balance_sheet') return balanceSheet(table);
  return cashFlow(table);
}

/** Debt to equity and the investments share of assets for the latest year: balance-sheet strength at a glance. Empty without the rows. */
export function balanceStrip(table: FinTable): StripItem[] {
  const last = periodsOf(table).length - 1;
  if (last < 0) return [];
  const at = (label: string) => rowValues(table, label)?.[last] ?? null;
  const equity = sumOf([rowValues(table, 'Equity Capital'), rowValues(table, 'Reserves')], last + 1)[last];
  const debt = at('Borrowings');
  const investments = at('Investments');
  const assets = at('Total Assets');
  const items: StripItem[] = [];
  if (debt !== null && equity !== null && equity > 0) items.push({ label: 'Debt to equity', value: `${(debt / equity).toFixed(2)}x` });
  if (investments !== null && assets !== null && assets > 0) items.push({ label: 'Investments share of assets', value: `${Math.round((investments / assets) * 100)}%` });
  return items;
}

/** Rows that carry a total are bold with a light background. */
export function rowTone(label: string): 'subtotal' | null {
  return SUBTOTAL_ROWS.has(label) ? 'subtotal' : null;
}

/** True when a row holds a value for a single year and a dash for the rest (a line item the company only reported once). */
export function isSparseRow(cells: readonly string[]): boolean {
  const filled = cells.filter((c) => parseCell(c) !== null).length;
  return filled > 0 && filled <= MAX_SPARSE_FILLED;
}

/** Separates one-year rows from the rest so the table can fold them away; nothing is folded in a short table. */
export function splitSparseRows<T extends { readonly cells: readonly string[] }>(rows: readonly T[]): { main: T[]; sparse: T[] } {
  const periods = rows[0]?.cells.length ?? 0;
  if (periods < SPARSE_MIN_PERIODS) return { main: [...rows], sparse: [] };
  return { main: rows.filter((r) => !isSparseRow(r.cells)), sparse: rows.filter((r) => isSparseRow(r.cells)) };
}
