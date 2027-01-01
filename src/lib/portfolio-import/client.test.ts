import { describe, expect, it, vi } from 'vitest';
import { ACCEPTED_IMPORT_TYPES, parseExtractResponse, uploadPortfolioImport } from './client';
import type { ProposedChange } from './types';

const sampleChange: ProposedChange = {
  tempId: 't1',
  extracted: { rawName: 'TCS', rawSymbol: 'TCS', quantity: 10, avgPrice: 3500 },
  matchStatus: 'matched',
  matchedSymbol: 'TCS',
  matchedName: 'Tata Consultancy Services',
  candidates: [],
  action: 'create',
  existingHoldingId: null,
  before: null,
  after: { quantity: 10, avgPrice: 3500 },
};

describe('portfolio-import client helper (#1117)', () => {
  it('accepts structured spreadsheets, docs, PDFs, and images', () => {
    expect(ACCEPTED_IMPORT_TYPES).toContain('.csv');
    expect(ACCEPTED_IMPORT_TYPES).toContain('.xlsx');
    expect(ACCEPTED_IMPORT_TYPES).toContain('.docx');
    expect(ACCEPTED_IMPORT_TYPES).toContain('.pdf');
    expect(ACCEPTED_IMPORT_TYPES).toContain('image/*');
  });

  it('parses a successful extract response with optional warnings and skipped rows', () => {
    const result = parseExtractResponse(true, {
      data: [sampleChange],
      warnings: ['Too long to read whole.'],
      skippedRows: [{ row: 2, reason: 'Missing quantity.' }],
    });
    expect(result).toEqual({
      ok: true,
      changes: [sampleChange],
      warnings: ['Too long to read whole.'],
      skippedRows: [{ row: 2, reason: 'Missing quantity.' }],
    });
  });

  it('defaults missing warnings and skippedRows to empty arrays', () => {
    const result = parseExtractResponse(true, { data: [sampleChange] });
    expect(result).toEqual({
      ok: true,
      changes: [sampleChange],
      warnings: [],
      skippedRows: [],
    });
  });

  it('treats a 200 response without an array data field as an error', () => {
    const result = parseExtractResponse(true, { data: null });
    expect(result).toEqual({
      ok: false,
      errorCode: null,
      message: "Couldn't read that file. Try again.",
    });
  });

  it('prefers message over hint on error responses and preserves errorCode', () => {
    expect(
      parseExtractResponse(false, {
        error: 'no_ai_key',
        message: 'Add your AI key in Settings.',
        hint: 'Fallback hint.',
      })
    ).toEqual({
      ok: false,
      errorCode: 'no_ai_key',
      message: 'Add your AI key in Settings.',
    });

    expect(parseExtractResponse(false, { error: 'rate_limit', hint: 'Try again in a minute.' })).toEqual({
      ok: false,
      errorCode: 'rate_limit',
      message: 'Try again in a minute.',
    });

    expect(parseExtractResponse(false, null)).toEqual({
      ok: false,
      errorCode: null,
      message: "Couldn't read that file. Try again.",
    });
  });

  it('uploads the file as FormData to /api/portfolio-import/extract', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: [sampleChange], warnings: [], skippedRows: [] }), { status: 200 })
    );
    const file = new File(['symbol,quantity,avgPrice\nTCS,10,3500'], 'holdings.csv', { type: 'text/csv' });

    const result = await uploadPortfolioImport(file, fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/portfolio-import/extract');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBeInstanceOf(FormData);
    expect((init?.body as FormData).get('file')).toBe(file);
    expect(result).toEqual({ ok: true, changes: [sampleChange], warnings: [], skippedRows: [] });
  });

  it('returns a friendly error when the request throws', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new Error('network down'));
    const file = new File(['a,b'], 'holdings.csv', { type: 'text/csv' });

    const result = await uploadPortfolioImport(file, fetchMock);
    expect(result).toEqual({
      ok: false,
      errorCode: null,
      message: "Couldn't read that file. Try again.",
    });
  });
});
