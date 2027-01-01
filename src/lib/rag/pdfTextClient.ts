// Thin server-side client for the fundamentals-api's
// `POST /documents/extract-text` (Phase 10 / ADR 0020). Used by the corpus
// indexer to turn an annual-report / DRHP PDF URL into text for chunking.
//
// Guarded by the same `IPO_INGEST_TOKEN` shared secret the service's other
// trusted-caller route uses.

import { dataServiceHeaders } from '@/lib/net/dataServiceHeaders';

const BASE_URL = process.env.FUNDAMENTALS_API_URL ?? 'http://localhost:8420';

export interface PdfTextResult {
  text: string;
  pageCount: number;
  bytes: number;
}

/** `unreadable`: this document gave no text (the service answered 422, or it has none). `unavailable`: nothing is known
 * about the document, because the service was not reached or did not do the work. */
export type PdfTextRead =
  | { status: 'ok'; pdf: PdfTextResult }
  | { status: 'unreadable' }
  | { status: 'unavailable' };

export async function readPdfText(
  url: string,
  opts: { maxPages?: number; timeoutMs?: number } = {}
): Promise<PdfTextRead> {
  const token = process.env.IPO_INGEST_TOKEN;
  if (!token) return { status: 'unavailable' };

  try {
    const response = await fetch(`${BASE_URL}/documents/extract-text`, {
      method: 'POST',
      headers: dataServiceHeaders({ 'content-type': 'application/json', authorization: `Bearer ${token}` }),
      body: JSON.stringify({ url, max_pages: opts.maxPages ?? null }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
    });
    if (!response.ok) return { status: response.status === 422 ? 'unreadable' : 'unavailable' };
    const body = (await response.json()) as { text?: string; page_count?: number; bytes?: number };
    if (!body.text?.trim()) return { status: 'unreadable' };
    return { status: 'ok', pdf: { text: body.text, pageCount: body.page_count ?? 0, bytes: body.bytes ?? 0 } };
  } catch {
    return { status: 'unavailable' };
  }
}

/** The text, or `null` when there is none for any reason. */
export async function fetchPdfText(
  url: string,
  opts: { maxPages?: number; timeoutMs?: number } = {}
): Promise<PdfTextResult | null> {
  const read = await readPdfText(url, opts);
  return read.status === 'ok' ? read.pdf : null;
}
