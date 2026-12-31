// Reads the first sheet of the XLSX on stdin and writes its rows as JSON to stdout (#1096). It runs as its own process
// (see readXlsxRows.ts) because a few kilobytes of workbook can make ExcelJS loop or allocate without end; here it can
// be killed, or run out of memory, without touching the server. Plain CommonJS so Node runs it as it is.

/* eslint-disable @typescript-eslint/no-require-imports */
const ExcelJS = require('exceljs');

/** Parts that never change a cell's value, and that ExcelJS would expand one entry per cell or column. */
const IGNORED_NODES = ['cols', 'dataValidations', 'conditionalFormatting'];
// One past what the parser accepts, so it can still say the file has too many rows.
const MAX_ROWS = 5002;
const MAX_COLUMNS = 256;
const MAX_CELL_CHARS = 500;

/** Unwraps ExcelJS's richer cell values (formula results, rich text, hyperlinks, dates) down to a plain primitive. */
function cellToPrimitive(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('result' in value) return cellToPrimitive(value.result);
    if (Array.isArray(value.richText)) return cellToPrimitive(value.richText.map((r) => r.text ?? '').join(''));
    return 'text' in value ? cellToPrimitive(value.text) : null;
  }
  return typeof value === 'string' ? value.slice(0, MAX_CELL_CHARS) : value;
}

async function readRows(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer, { ignoreNodes: IGNORED_NODES });
  const worksheet = workbook.worksheets[0];
  if (!worksheet) return { rows: null };
  const rows = [];
  // Blank rows are left out, so each row's number in the sheet goes with it.
  const rowNumbers = [];
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    // `row.values` is 1-indexed: index 0 is always undefined.
    if (rows.length >= MAX_ROWS) return;
    rows.push(row.values.slice(1, MAX_COLUMNS + 1).map(cellToPrimitive));
    rowNumbers.push(row.number);
  });
  return { rows, rowNumbers };
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  process.stdout.write(JSON.stringify(await readRows(Buffer.concat(chunks))));
}

main().catch((err) => {
  process.stderr.write(String(err?.message ?? err));
  // The parent reads this code as "not a readable workbook".
  process.exitCode = 2;
});
