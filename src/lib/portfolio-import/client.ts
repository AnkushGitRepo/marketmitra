import type { SkippedRow } from './extractStructured';
import type { ProposedChange } from './types';

export const ACCEPTED_IMPORT_TYPES =
  '.csv,.xlsx,.docx,.pdf,image/*,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const FALLBACK_IMPORT_ERROR = "Couldn't read that file. Try again.";

export type PortfolioImportExtractResult =
  | {
      readonly ok: true;
      readonly changes: ProposedChange[];
      readonly warnings: string[];
      readonly skippedRows: SkippedRow[];
    }
  | {
      readonly ok: false;
      readonly errorCode: string | null;
      readonly message: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Normalizes the JSON body returned by POST /api/portfolio-import/extract. */
export function parseExtractResponse(ok: boolean, body: unknown): PortfolioImportExtractResult {
  const record = isRecord(body) ? body : null;
  if (!ok) {
    const errorCode = typeof record?.error === 'string' ? record.error : null;
    const message =
      typeof record?.message === 'string'
        ? record.message
        : typeof record?.hint === 'string'
          ? record.hint
          : FALLBACK_IMPORT_ERROR;
    return { ok: false, errorCode, message };
  }

  if (!Array.isArray(record?.data)) {
    return { ok: false, errorCode: null, message: FALLBACK_IMPORT_ERROR };
  }

  return {
    ok: true,
    changes: record.data as ProposedChange[],
    warnings: Array.isArray(record.warnings) ? (record.warnings as string[]) : [],
    skippedRows: Array.isArray(record.skippedRows) ? (record.skippedRows as SkippedRow[]) : [],
  };
}

/** Uploads a holdings file to the stateless extract endpoint for review before saving. */
export async function uploadPortfolioImport(
  file: File,
  fetchFn: typeof fetch = fetch
): Promise<PortfolioImportExtractResult> {
  try {
    const form = new FormData();
    form.append('file', file);
    const res = await fetchFn('/api/portfolio-import/extract', { method: 'POST', body: form });
    const body = await res.json().catch(() => null);
    return parseExtractResponse(res.ok, body);
  } catch {
    return { ok: false, errorCode: null, message: FALLBACK_IMPORT_ERROR };
  }
}
