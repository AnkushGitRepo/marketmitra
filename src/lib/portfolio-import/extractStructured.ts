// Deterministic extraction for XLSX/CSV portfolio exports (ADR 0022,
// part C). No AI call — exact numbers, no cost, and no reliance on a
// model to transcribe figures it could get wrong. Column names vary a lot
// across brokers, so the header row is *detected* by keyword rather than
// assumed to be row 1.

import { parse as parseCsvSync } from 'csv-parse/sync';
import { isSummaryLabel, mergeDuplicates, normalizeSymbol, parseAmount } from './normalize';
import { readXlsxRows, type ReadOptions } from './readXlsxRows';
import type { ExtractedHolding } from './types';

// Aliases are matched against the normalized header (lower-case, "." and "_" turned into spaces), in priority order:
// "avg cost" wins over a plain "price" column such as a Closing Price.
const SYMBOL_HEADERS = ['symbol', 'ticker', 'scrip', 'instrument', 'security', 'stock', 'company'];
const QTY_HEADERS = ['net qty', 'quantity', 'qty', 'no of shares', 'shares', 'units', 'holding qty'];
const PRICE_HEADERS = [
  'avg price',
  'average price',
  'buy price',
  'avg cost',
  'average cost',
  'purchase price',
  'buy avg',
  'average',
  'avg',
  'cost',
  'price',
  'rate',
];

const HEADER_SCAN_ROWS = 5;
// Far above a holdings export with every tranche on its own row.
const MAX_SHEET_ROWS = 5000 + 1;
const CSV_DELIMITERS = [',', ';', '\t'] as const;
const COLUMN_LABELS = { symbol: 'Symbol', qty: 'Quantity', price: 'Avg Price' } as const;

export interface SkippedRow {
  /** 1-based row number in the file, counting the header row. */
  readonly row: number;
  readonly reason: string;
}

export interface ParseOutcome {
  readonly holdings: ExtractedHolding[];
  readonly skippedRows: SkippedRow[];
  readonly warnings: string[];
  /** Column names (Symbol, Quantity, Avg Price) that could not be found. Empty when the header was recognised. */
  readonly missingColumns: string[];
  /** A plain-language reason when no holdings came out; null otherwise. */
  readonly error: string | null;
}

const failure = (error: string, missingColumns: string[] = []): ParseOutcome => ({ holdings: [], skippedRows: [], warnings: [], missingColumns, error });

function normalizeHeader(cell: unknown): string {
  return String(cell ?? '')
    .toLowerCase()
    .replace(/[._]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface ColumnIndexes {
  symbolCol: number;
  qtyCol: number;
  priceCol: number;
}

/** First column containing the highest-priority alias that appears anywhere in the row. */
function findCol(normalized: readonly string[], aliases: readonly string[]): number {
  for (const alias of aliases) {
    const i = normalized.findIndex((c) => c.includes(alias));
    if (i !== -1) return i;
  }
  return -1;
}

function locateColumns(headerRow: readonly unknown[]): { columns: ColumnIndexes; found: number } {
  const normalized = headerRow.map(normalizeHeader);
  const columns = { symbolCol: findCol(normalized, SYMBOL_HEADERS), qtyCol: findCol(normalized, QTY_HEADERS), priceCol: findCol(normalized, PRICE_HEADERS) };
  return { columns, found: Object.values(columns).filter((i) => i !== -1).length };
}

function missingFrom(columns: ColumnIndexes): string[] {
  return [
    ...(columns.symbolCol === -1 ? [COLUMN_LABELS.symbol] : []),
    ...(columns.qtyCol === -1 ? [COLUMN_LABELS.qty] : []),
    ...(columns.priceCol === -1 ? [COLUMN_LABELS.price] : []),
  ];
}

function missingMessage(missing: readonly string[]): string {
  const list = missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}` : missing[0];
  return `Couldn't find the ${list} column${missing.length > 1 ? 's' : ''}. Expected headers like Symbol, Quantity and Avg Price.`;
}

const isBlank = (row: readonly unknown[]): boolean => row.every((c) => String(c ?? '').trim() === '');

function mergeNotes(rows: readonly ExtractedHolding[]): string[] {
  const counts = new Map<string, { label: string; n: number }>();
  for (const h of rows) {
    const label = h.rawSymbol ?? h.rawName ?? '';
    // Matched as mergeDuplicates does: a name differing only in letter case is the same company.
    const key = label.toLowerCase();
    const seen = counts.get(key);
    counts.set(key, { label: seen?.label ?? label, n: (seen?.n ?? 0) + 1 });
  }
  return [...counts.values()]
    .filter(({ n }) => n > 1)
    .map(({ label, n }) => `${label} appeared ${n} times; combined into one holding at the weighted average price.`);
}

/**
 * Maps broker-export rows to holdings. Looks for the header in the first few rows, cleans symbols and rupee
 * strings, skips sold-out and "Total" rows (reporting each), and merges repeated tickers by weighted average
 * cost. Never throws: a file it cannot use comes back with `error` set.
 * `rowNumbers` gives each row's number in the file, for readers that leave blank rows out.
 */
export function parseHoldingRows(rows: readonly (readonly unknown[])[], rowNumbers?: readonly number[]): ParseOutcome {
  if (rows.every((r) => isBlank(r ?? []))) return failure('That file is empty.');
  if (rows.length > MAX_SHEET_ROWS) return failure('That file has more than 5,000 rows. Upload a holdings export, not a transaction history.');

  let headerIndex = -1;
  let columns: ColumnIndexes | null = null;
  let best: { columns: ColumnIndexes; found: number } | null = null;
  for (let i = 0; i < Math.min(HEADER_SCAN_ROWS, rows.length); i++) {
    const candidate = locateColumns(rows[i] ?? []);
    if (candidate.found === 3) {
      headerIndex = i;
      columns = candidate.columns;
      break;
    }
    if (candidate.found > (best?.found ?? 0)) best = candidate;
  }
  if (!columns) {
    const missing = best ? missingFrom(best.columns) : Object.values(COLUMN_LABELS);
    return failure(missingMessage(missing), missing);
  }

  const parsed: ExtractedHolding[] = [];
  const skippedRows: SkippedRow[] = [];
  rows.slice(headerIndex + 1).forEach((row, offset) => {
    const cells = row ?? [];
    if (isBlank(cells)) return;
    const index = headerIndex + offset + 1;
    const rowNumber = rowNumbers?.[index] ?? index + 1;
    const label = String(cells[columns.symbolCol] ?? '').trim();
    if (!label) return void skippedRows.push({ row: rowNumber, reason: 'No symbol.' });
    if (isSummaryLabel(label)) return void skippedRows.push({ row: rowNumber, reason: 'Summary row ("Total").' });
    const quantity = parseAmount(cells[columns.qtyCol]);
    if (!(quantity > 0)) return void skippedRows.push({ row: rowNumber, reason: `${label}: quantity is zero, negative or missing.` });
    const avgPrice = parseAmount(cells[columns.priceCol]);
    if (!(avgPrice > 0)) return void skippedRows.push({ row: rowNumber, reason: `${label}: average price is zero, negative or missing.` });
    const id = normalizeSymbol(label);
    if (id) parsed.push({ rawSymbol: id.symbol, rawName: id.name, quantity, avgPrice });
  });

  const holdings = mergeDuplicates(parsed);
  if (holdings.length === 0) return { ...failure('No holdings with a quantity and average price above zero were found in that file.'), skippedRows };
  return { holdings, skippedRows, warnings: mergeNotes(parsed), missingColumns: [], error: null };
}

/** Compatibility wrapper: the holdings, or null when the file yielded none. */
export function rowsToHoldings(rows: unknown[][]): ExtractedHolding[] | null {
  const { holdings } = parseHoldingRows(rows);
  return holdings.length > 0 ? holdings : null;
}

export async function parseXlsxBuffer(buffer: Buffer, options?: ReadOptions): Promise<ParseOutcome> {
  const read = await readXlsxRows(buffer, options);
  if (read.status === 'too_complex') return failure('That workbook is too complex to read. Export only your holdings, or save it as CSV, and upload that.');
  return read.rows ? parseHoldingRows(read.rows, read.rowNumbers) : failure('That workbook has no sheets.');
}

/** Picks the delimiter that appears most in the first non-empty line, so comma, semicolon and tab exports all work. */
function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  return CSV_DELIMITERS.reduce((best, d) => (first.split(d).length > first.split(best).length ? d : best), CSV_DELIMITERS[0]);
}

export function parseCsvText(raw: string): ParseOutcome {
  const text = raw.replace(/^\uFEFF/, '');
  if (text.trim() === '') return failure('That file is empty.');
  try {
    const rows = parseCsvSync(text, {
      delimiter: detectDelimiter(text),
      relax_column_count: true,
      relax_quotes: true,
    }) as unknown[][];
    // Blank lines are dropped here, after numbering, so a skipped row is reported by its line in the file.
    const filled = rows.map((row, i) => ({ row, number: i + 1 })).filter(({ row }) => !isBlank(row));
    return parseHoldingRows(
      filled.map(({ row }) => row),
      filled.map(({ number }) => number),
    );
  } catch {
    return failure("That file doesn't look like a CSV. Export your holdings as CSV or XLSX from your broker.");
  }
}

export function extractFromCsv(text: string): ExtractedHolding[] | null {
  const { holdings } = parseCsvText(text);
  return holdings.length > 0 ? holdings : null;
}
