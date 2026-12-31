// A few kilobytes of workbook can ask the spreadsheet library for billions of cells (#1096). Every parse here runs in
// a child process with a timeout, so a regression fails the test and does not hang the suite.

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { ParseOutcome } from './extractStructured';

const HELPER = path.join(__dirname, 'parseInChild.testHelper.mjs');
const SHEET = 'xl/worksheets/sheet1.xml';
const CHILD_TIMEOUT_MS = 30_000;
const DEADLINE_MS = 5_000;
const HOLDING = { rawSymbol: 'TCS', rawName: null, quantity: 10, avgPrice: 3200 };

function parse(buffer: Buffer): ParseOutcome {
  const output = execFileSync(process.execPath, [HELPER, String(DEADLINE_MS)], { input: buffer, timeout: CHILD_TIMEOUT_MS, killSignal: 'SIGKILL' });
  return JSON.parse(output.toString()) as ParseOutcome;
}

async function workbook(rows: unknown[][] = [['Symbol', 'Quantity', 'Avg Price'], ['TCS', 10, 3200]]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Holdings').addRows(rows);
  return Buffer.from(await book.xlsx.writeBuffer());
}

/** A normal workbook with one piece of its XML edited by hand. */
async function edited(part: string, at: string, replacement: string): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await workbook());
  const xml = await zip.file(part)!.async('string');
  expect(xml).toContain(at);
  zip.file(part, xml.replace(at, replacement));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const afterRows = (node: string) => edited(SHEET, '</sheetData>', `</sheetData>${node}`);

describe('parseXlsxBuffer limits (#1096)', { timeout: CHILD_TIMEOUT_MS + 5_000 }, () => {
  it.each([
    ['a validation list over the whole sheet', () => afterRows('<dataValidations count="1"><dataValidation type="list" sqref="A1:XFD1048576"/></dataValidations>')],
    ['column settings far past the last column', () => edited(SHEET, '<sheetData>', '<cols><col min="1" max="2000000000" width="9"/></cols><sheetData>')],
  ])('does not expand %s, and still reads the holdings', async (_, build) => {
    expect(parse(await build()).holdings).toEqual([HOLDING]);
  });

  it.each([
    ['merged cells over the whole sheet', () => afterRows('<mergeCells count="1"><mergeCell ref="A1:XFD1048576"/></mergeCells>')],
    [
      'a defined name over the whole sheet',
      () => edited('xl/workbook.xml', '</sheets>', "</sheets><definedNames><definedName name=\"all\">'Holdings'!$A$1:$XFD$1048576</definedName></definedNames>"),
    ],
    ['a row number in the billions', () => edited(SHEET, '</sheetData>', '<row r="4000000000"><c r="A4000000000"><v>1</v></c></row></sheetData>')],
  ])('gives up on %s with a plain message', async (_, build) => {
    const outcome = parse(await build());
    expect(outcome.holdings).toEqual([]);
    expect(outcome.error).toContain('too complex');
  });

  it('keeps merged titles and a header that starts after an empty column', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Holdings');
    sheet.getCell('B1').value = 'My holdings';
    sheet.mergeCells('B1:D1');
    sheet.getRow(2).values = [undefined, 'Symbol', 'Quantity', 'Avg Price'];
    sheet.getRow(3).values = [undefined, 'TCS', 10, 3200];
    expect(parse(Buffer.from(await book.xlsx.writeBuffer())).holdings).toEqual([HOLDING]);
  });

  it('refuses a sheet with more than 5,000 rows', async () => {
    const rows = [['Symbol', 'Quantity', 'Avg Price'], ...Array.from({ length: 6000 }, () => ['TCS', 1, 1])];
    expect(parse(await workbook(rows)).error).toContain('5,000 rows');
  });
});
