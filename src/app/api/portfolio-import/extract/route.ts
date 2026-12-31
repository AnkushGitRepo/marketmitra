import { NextResponse } from 'next/server';
import { withRateLimit } from '@/lib/rateLimit';
import { getCurrentUserId } from '@/lib/currentUserId';
import { getUserAiConfig } from '@/lib/ai/userAiConfig';
import { parseCsvText, parseXlsxBuffer, type SkippedRow } from '@/lib/portfolio-import/extractStructured';
import { extractFromDocx, extractFromImage, extractFromPdf } from '@/lib/portfolio-import/extractUnstructured';
import { buildProposedChanges } from '@/lib/portfolio-import/diff';
import { checkFileContent, sniffImageType, type FileKind } from '@/lib/portfolio-import/fileChecks';
import { mergeDuplicates } from '@/lib/portfolio-import/normalize';
import { MAX_IMPORT_ROWS, type ExtractedHolding } from '@/lib/portfolio-import/types';

// ADR 0022, part C — file-based portfolio import, extract step. Writes
// nothing: returns a proposed diff for the user to review and (separately,
// explicitly) approve via POST /api/portfolio-import/confirm.
export const dynamic = 'force-dynamic';
// Image/PDF/DOCX extraction is a real AI call on top of the upload itself.
export const maxDuration = 60;

const MAX_FILE_BYTES = 10 * 1024 * 1024;
// The boundaries and part headers that multipart adds around the file.
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;
const TOO_LARGE = 'That file is too large (max 10 MB).';

function detectKind(file: File): FileKind | null {
  const name = file.name.toLowerCase();
  const type = file.type;
  if (type === 'text/csv' || name.endsWith('.csv')) return 'csv';
  if (type.includes('spreadsheetml') || name.endsWith('.xlsx')) return 'xlsx';
  if (type.includes('wordprocessingml') || name.endsWith('.docx')) return 'docx';
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (type.startsWith('image/')) return 'image';
  return null;
}

/** The standard envelope; `error` is a code the screens switch on, the words are in `message` or `hint`. */
function fail(error: string, status: number, detail: { message?: string; hint?: string } = {}) {
  return NextResponse.json({ success: false, data: null, error, ...detail }, { status });
}

const unreadable = (message: string) => fail('unreadable', 422, { message });

async function handlePOST(request: Request) {
  const startedAt = Date.now();
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);

  // Refused before the body is read into memory.
  if (Number(request.headers.get('content-length')) > MAX_FILE_BYTES + MULTIPART_OVERHEAD_BYTES) return unreadable(TOO_LARGE);

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return unreadable('No file was uploaded.');
  if (file.size === 0) return unreadable('That file is empty.');
  if (file.size > MAX_FILE_BYTES) return unreadable(TOO_LARGE);

  if (file.name.toLowerCase().endsWith('.xls')) return unreadable('Old .xls files are not supported. Save it as .xlsx or .csv and upload that.');
  const kind = detectKind(file);
  if (!kind) return unreadable('Unsupported file type. Use an image, CSV, XLSX, DOCX, or PDF.');

  const buffer = Buffer.from(await file.arrayBuffer());
  const rejected = await checkFileContent(kind, buffer);
  if (rejected) return unreadable(rejected);
  let holdings: ExtractedHolding[] | null;
  let warnings: readonly string[] = [];
  // Rows of a spreadsheet that were left out, so the user can be told which (#1082).
  let skippedRows: readonly SkippedRow[] = [];

  if (kind === 'csv') {
    const outcome = parseCsvText(buffer.toString('utf-8'));
    if (outcome.error) return unreadable(outcome.error);
    ({ holdings, warnings, skippedRows } = outcome);
  } else if (kind === 'xlsx') {
    try {
      const outcome = await parseXlsxBuffer(buffer);
      if (outcome.error) return unreadable(outcome.error);
      ({ holdings, warnings, skippedRows } = outcome);
    } catch {
      return unreadable('Could not read that XLSX file — it may be corrupted.');
    }
  } else {
    // image / pdf / docx go through the user's own AI key (ADR 0018 §2).
    const aiConfig = await getUserAiConfig(userId);
    if (!aiConfig) {
      return fail('no_ai_key', 400, { hint: 'Add your AI provider key in Settings.' });
    }
    const result =
      kind === 'image'
        ? await extractFromImage(aiConfig, buffer, sniffImageType(buffer)!)
        : kind === 'pdf'
          ? await extractFromPdf(aiConfig, buffer)
          : await extractFromDocx(aiConfig, buffer);
    if (!result.ok) return unreadable(result.error);
    // A statement may list each purchase separately; the cap below counts holdings, as for spreadsheets.
    holdings = mergeDuplicates(result.holdings);
    warnings = result.warnings;
  }

  if (!holdings || holdings.length === 0) {
    return fail('no_holdings_found', 422, { message: "Couldn't find any recognizable holdings in that file." });
  }

  if (holdings.length > MAX_IMPORT_ROWS) {
    return unreadable(`That file has ${holdings.length} holdings and one import takes up to ${MAX_IMPORT_ROWS}. Split it into smaller files.`);
  }

  const changes = await buildProposedChanges(userId, holdings, startedAt);
  return NextResponse.json({ success: true, data: changes, warnings, skippedRows, error: null });
}

export const POST = withRateLimit(handlePOST, 'ai');
