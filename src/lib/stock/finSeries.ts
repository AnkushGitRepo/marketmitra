// Turns the formatted financial statement tables into chart series, summary figures and row styling hints (#636, #639).
// Pure: no clock, no network.

import { formatChartValue, type Better } from './chartScale';
import { isPartPeriodHeader, type FinTable } from '@/lib/dashboard/transforms';

export type StatementKind = 'profit_and_loss' | 'balance_sheet' | 'cash_flow';
export type ChartUnit = 'cr' | 'pct';
export type ChartLayout = 'grouped' | 'stacked' | 'lines';
/** How many of the latest financial years a chart shows. */
export type ChartWindow = number | 'all';

export interface ChartSeries {
  readonly name: string;
  /** A design-token colour. Series are also told apart by the legend and tooltip, never by hue alone. */
  readonly color: string;
  /** Used for a bar below zero, so a loss never wears the colour of a gain. */
  readonly negativeColor?: string;
  /** One value per period; null where the data has none, drawn as a gap and never as zero. */
  readonly values: ReadonlyArray<number | null>;
  /** The value of the year just before the first one shown, so that year can still show its change. */
  readonly prev: number | null;
  /** Lines on the right-hand axis (a growth rate against sales in rupees) have their own scale and unit. */
  readonly axis?: 'left' | 'right';
  readonly unit?: ChartUnit;
  /** Whether a rise is good news (profit), bad (borrowings) or neither; sets the colour of the change in the tooltip. */
  readonly better: Better;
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

export interface ChartSet {
  readonly charts: ChartSpec[];
  /** Names the columns left out because they are not full financial years; null when none were. */
  readonly note: string | null;
}

export interface StripItem {
  readonly label: string;
  readonly value: string;
}

type Values = ReadonlyArray<number | null>;

const SPARSE_MIN_PERIODS = 4;
const MAX_SPARSE_FILLED = 1;
const CAGR_YEARS = 5;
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

const monthOf = (label: string): string => label.trim().split(/\s+/)[0].slice(0, 3).toLowerCase();

/** The columns that are full financial years: those ending in the month most columns end in, unless marked as a quarter or not 12 months. The rest (a half year, a nine-month stub, a 15-month year) are named, not plotted. */
export function annualColumns(periodLabels: readonly string[]): { keep: number[]; dropped: string[] } {
  const counts = new Map<string, number>();
  const whole = periodLabels.filter((l) => !isPartPeriodHeader(l));
  whole.forEach((l) => counts.set(monthOf(l), (counts.get(monthOf(l)) ?? 0) + 1));
  let modal = '';
  let best = 0;
  whole.forEach((l) => {
    const c = counts.get(monthOf(l)) ?? 0;
    if (c >= best) {
      best = c;
      modal = monthOf(l);
    }
  });
  const keep = periodLabels.flatMap((l, i) => (monthOf(l) === modal && !isPartPeriodHeader(l) ? [i] : []));
  return { keep, dropped: periodLabels.filter((_, i) => !keep.includes(i)) };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const yearOf = (label: string): number | null => {
  const m = /(\d{2})\s*$/.exec(label.trim());
  return m ? Number(m[1]) : null;
};

/** True when `label` is the financial year right after `before` (or when either has no readable year, so nothing is hidden). */
export function isNextYear(before: string, label: string): boolean {
  const a = yearOf(before);
  const b = yearOf(label);
  return a === null || b === null || b - a === 1;
}

/** Financial years skipped between consecutive plotted columns (same year-end month), e.g. `Mar 17` between `Mar 16` and `Mar 18`. */
export function missingYears(periodLabels: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 1; i < periodLabels.length; i += 1) {
    const a = yearOf(periodLabels[i - 1]);
    const b = yearOf(periodLabels[i]);
    const month = MONTHS.indexOf(monthOf(periodLabels[i]));
    if (a === null || b === null || month < 0 || b - a < 2 || b - a > 10) continue;
    const name = monthOf(periodLabels[i]);
    for (let y = a + 1; y < b; y += 1) out.push(`${name[0].toUpperCase()}${name.slice(1)} ${String(y).padStart(2, '0')}`);
  }
  return out;
}

function annualTable(table: FinTable): { table: FinTable; dropped: string[] } {
  const { keep, dropped } = annualColumns(table.cols.slice(1));
  if (dropped.length === 0) return { table, dropped };
  return {
    table: { cols: [table.cols[0], ...keep.map((i) => table.cols[i + 1])], rows: table.rows.map((r) => ({ label: r.label, cells: keep.map((i) => r.cells[i] ?? '—') })) },
    dropped,
  };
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

type SeriesInput = Omit<ChartSeries, 'prev' | 'better'> & { better?: Better };
const series = (input: SeriesInput): ChartSeries => ({ ...input, prev: null, better: input.better ?? 'up' });

function profitAndLoss(table: FinTable): ChartSpec[] {
  const periods = periodsOf(table);
  const revenue = rowValues(table, 'Sales');
  const operating = rowValues(table, 'Operating Profit');
  const net = rowValues(table, 'Net Profit');
  const opm = rowValues(table, 'OPM %');
  const charts: ChartSpec[] = [];
  if (hasData(revenue)) {
    const growth = revenue.map((v, i) => (i === 0 || !isNextYear(periods[i - 1], periods[i]) ? null : yoyPct(v, revenue[i - 1])));
    charts.push({
      id: 'pl-sales',
      title: 'Sales (₹ crore) and growth on the year before',
      unit: 'cr',
      layout: 'grouped',
      periods,
      bars: [series({ name: 'Sales', color: 'var(--app-text-muted)', values: revenue })],
      lines: [series({ name: 'Sales growth', color: 'var(--app-ink)', values: growth, axis: 'right', unit: 'pct', better: 'none' })],
      zeroLine: false,
    });
  }
  const profitBars = [
    series({ name: 'Operating profit', color: 'var(--app-teal)', negativeColor: 'var(--app-loss-soft)', values: operating ?? [] }),
    series({ name: 'Net profit', color: 'var(--app-gain)', negativeColor: 'var(--app-loss)', values: net ?? [] }),
  ].filter((s) => hasData(s.values));
  if (profitBars.length > 0) charts.push({ id: 'pl-profit', title: 'Operating profit and net profit (₹ crore)', unit: 'cr', layout: 'grouped', periods, bars: profitBars, lines: [], zeroLine: true });
  const netMargin: Values = periods.map((_, i) => {
    const n = net?.[i] ?? null;
    const r = revenue?.[i] ?? null;
    return n === null || r === null || r <= 0 ? null : (n / r) * 100;
  });
  const lines = [
    series({ name: 'Operating margin', color: 'var(--app-ink)', values: opm ?? [], better: 'up' }),
    series({ name: 'Net margin', color: 'var(--app-teal-strong)', values: netMargin }),
  ].filter((s) => hasData(s.values));
  if (lines.length > 0) charts.push({ id: 'pl-margins', title: 'Margins (% of sales)', unit: 'pct', layout: 'lines', periods, bars: [], lines, zeroLine: true });
  return charts;
}

function balanceSheet(table: FinTable): ChartSpec[] {
  const periods = periodsOf(table);
  const n = periods.length;
  const get = (label: string) => rowValues(table, label);
  const liabilities = [
    series({ name: 'Equity and reserves', color: 'var(--app-teal-strong)', values: sumOf([get('Equity Capital'), get('Reserves')], n) }),
    series({ name: 'Borrowings', color: 'var(--app-warn-accent)', values: get('Borrowings') ?? [], better: 'down' }),
    series({ name: 'Other liabilities', color: 'var(--app-border-control)', values: get('Other Liabilities') ?? [], better: 'none' }),
  ].filter((s) => hasData(s.values));
  const assets = [
    series({ name: 'Fixed assets incl. CWIP', color: 'var(--app-text-muted)', values: sumOf([get('Fixed Assets'), get('CWIP')], n), better: 'none' }),
    series({ name: 'Investments', color: 'var(--app-teal)', values: get('Investments') ?? [] }),
    series({ name: 'Other assets', color: 'var(--app-border-control)', values: get('Other Assets') ?? [], better: 'none' }),
  ].filter((s) => hasData(s.values));
  const charts: ChartSpec[] = [];
  if (liabilities.length > 0) charts.push({ id: 'bs-liabilities', title: 'Liabilities and equity (₹ crore)', unit: 'cr', layout: 'stacked', periods, bars: liabilities, lines: [], zeroLine: false });
  if (assets.length > 0) charts.push({ id: 'bs-assets', title: 'Asset mix (₹ crore)', unit: 'cr', layout: 'stacked', periods, bars: assets, lines: [], zeroLine: false });
  return charts;
}

function cashFlow(table: FinTable): ChartSpec[] {
  const periods = periodsOf(table);
  const bars = [
    series({ name: 'Operating', color: 'var(--app-gain)', negativeColor: 'var(--app-loss)', values: rowValues(table, 'Cash from Operating Activity') ?? [] }),
    series({ name: 'Investing', color: 'var(--app-text-muted)', values: rowValues(table, 'Cash from Investing Activity') ?? [], better: 'none' }),
    series({ name: 'Financing', color: 'var(--app-border-control)', values: rowValues(table, 'Cash from Financing Activity') ?? [], better: 'none' }),
  ].filter((s) => hasData(s.values));
  if (bars.length === 0) return [];
  const fcf = rowValues(table, 'Free Cash Flow');
  const lines = hasData(fcf) ? [series({ name: 'Free cash flow', color: 'var(--app-ink)', values: fcf })] : [];
  return [{ id: 'cf', title: 'Cash flow by activity and free cash flow (₹ crore)', unit: 'cr', layout: 'grouped', periods, bars, lines, zeroLine: true }];
}

/** Keeps the latest `window` periods; each series remembers the year before them so the first year still shows its change. */
function windowed(spec: ChartSpec, window: ChartWindow): ChartSpec {
  const n = spec.periods.length;
  if (window === 'all' || n <= window) return spec;
  const start = n - window;
  const cut = (s: ChartSeries): ChartSeries => ({ ...s, values: s.values.slice(start), prev: s.values[start - 1] ?? null });
  return { ...spec, periods: spec.periods.slice(start), bars: spec.bars.map(cut), lines: spec.lines.map(cut) };
}

/** The charts for one statement, over full financial years only. Empty when the key rows are not in the data. */
export function buildCharts(statement: StatementKind, table: FinTable, window: ChartWindow): ChartSet {
  const { table: annual, dropped } = annualTable(table);
  if (periodsOf(annual).length === 0) return { charts: [], note: null };
  const build = statement === 'profit_and_loss' ? profitAndLoss : statement === 'balance_sheet' ? balanceSheet : cashFlow;
  const shown = build(annual).map((c) => windowed(c, window));
  // A year shown as a part period has figures, so it is named once, under "left out".
  const skipped = missingYears(shown[0]?.periods ?? []).filter((y) => !dropped.some((label) => isPartPeriodHeader(label) && label.startsWith(`${y} `)));
  const notes = [
    dropped.length > 0 ? `Left out of the charts because they are not full financial years: ${dropped.join(', ')}. The table has them.` : null,
    skipped.length > 0 ? `No figures for ${skipped.join(', ')} in the data, so the charts jump over ${skipped.length === 1 ? 'that year' : 'those years'}.` : null,
  ].filter((n): n is string => n !== null);
  return { charts: shown, note: notes.length > 0 ? notes.join(' ') : null };
}

/** Each bar as its share of its column's total (a composition view). Stacked charts only; others are returned as they are. */
export function toPercentMix(spec: ChartSpec): ChartSpec {
  if (spec.layout !== 'stacked') return spec;
  const total = (i: number) => spec.bars.reduce((sum, s) => sum + (s.values[i] ?? 0), 0);
  const share = (s: ChartSeries): ChartSeries => ({
    ...s,
    values: s.values.map((v, i) => (v === null || total(i) <= 0 ? null : (v / total(i)) * 100)),
    prev: null,
    unit: 'pct',
    better: 'none',
  });
  return { ...spec, title: spec.title.replace(' (₹ crore)', ' (share of total)'), unit: 'pct', bars: spec.bars.map(share) };
}

const lastOf = (values: Values | null): number | null => (values && values.length > 0 ? values[values.length - 1] : null);

function profitStatus(net: Values, periods: readonly string[]): string | null {
  const latest = lastOf(net);
  if (latest === null) return null;
  if (latest < 0) return 'Loss-making';
  if (latest === 0) return 'Break-even';
  let start = net.length - 1;
  while (start > 0 && (net[start - 1] ?? 0) > 0) start -= 1;
  if (start === 0) return 'Profitable every year shown';
  return net[start - 1] === null ? 'Profitable' : `Profitable since ${periods[start]}`;
}

/** Given only when the column CAGR_YEARS back is that many financial years before the latest; a missing or irregular year means it is not (#955). The columns are one year-end month each, named from their period end. */
function salesCagr(sales: Values, periods: readonly string[]): string | null {
  const last = sales.length - 1;
  const first = sales[last - CAGR_YEARS] ?? null;
  const end = sales[last] ?? null;
  const from = yearOf(periods[last - CAGR_YEARS] ?? '');
  const to = yearOf(periods[last] ?? '');
  if (from === null || to === null || to - from !== CAGR_YEARS) return null;
  if (first === null || end === null || first <= 0 || end <= 0) return null;
  return `${((Math.pow(end / first, 1 / CAGR_YEARS) - 1) * 100).toFixed(1)}%`;
}

/** The figures shown above a statement's charts, from full financial years only. Empty when the rows are missing. */
export function statementStrip(statement: StatementKind, table: FinTable): StripItem[] {
  const { table: annual } = annualTable(table);
  const periods = periodsOf(annual);
  if (periods.length === 0) return [];
  const items: StripItem[] = [];
  if (statement === 'profit_and_loss') {
    const sales = rowValues(annual, 'Sales');
    const cagr = sales ? salesCagr(sales, periods) : null;
    if (cagr) items.push({ label: '5-year sales growth (CAGR)', value: cagr });
    const opm = lastOf(rowValues(annual, 'OPM %'));
    if (opm !== null) items.push({ label: 'Latest operating margin', value: `${opm.toFixed(1)}%` });
    const net = rowValues(annual, 'Net Profit');
    const status = net ? profitStatus(net, periods) : null;
    if (status) items.push({ label: 'Profit status', value: status });
  } else if (statement === 'cash_flow') {
    const fcf = lastOf(rowValues(annual, 'Free Cash Flow'));
    if (fcf !== null) items.push({ label: 'Latest free cash flow', value: formatChartValue(fcf, 'cr') });
    const cfo = lastOf(rowValues(annual, 'CFO/EBITDA'));
    if (cfo !== null) items.push({ label: 'Operating cash flow to EBITDA', value: `${Math.round(cfo)}%` });
  } else {
    const last = periods.length - 1;
    const at = (label: string) => rowValues(annual, label)?.[last] ?? null;
    const equity = sumOf([rowValues(annual, 'Equity Capital'), rowValues(annual, 'Reserves')], last + 1)[last];
    const debt = at('Borrowings');
    const investments = at('Investments');
    const assets = at('Total Assets');
    if (debt !== null && equity !== null && equity > 0) items.push({ label: 'Debt to equity', value: `${(debt / equity).toFixed(2)}x` });
    if (investments !== null && assets !== null && assets > 0) items.push({ label: 'Investments share of assets', value: `${Math.round((investments / assets) * 100)}%` });
  }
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
