import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getUserAiConfig } from '@/lib/ai/userAiConfig';
import { getCurrentUserId } from '@/lib/currentUserId';
import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import { getScreenerFacetsOrNull, runScreenerPage } from '@/lib/dashboard/screener';
import { withRateLimit } from '@/lib/rateLimit';
import { answerOutages } from '@/lib/research/outage';
import { reportBusyResponse, tryAcquireReportSlot, withReportRelease } from '@/lib/research/reportLock';
import { ndjsonResponse } from '@/lib/research/report/ndjsonResponse';
import { gatherSectorInputs } from '@/lib/research/sector/gather';
import { liveSectorDeps } from '@/lib/research/sector/liveDeps';
import { runSectorReport } from '@/lib/research/sector/run';

export const dynamic = 'force-dynamic';
// Several model calls, most of which search the web, so a report takes minutes (the other AI routes allow the same).
export const maxDuration = 300;

const bodySchema = z.object({ theme: z.string().trim().min(2).max(80) });

const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ success: false, error, ...extra }, { status });

/** The screener's sectors and industries; an unanswered read is an outage, not a theme list with nothing in it. */
async function facets() {
  const found = await getScreenerFacetsOrNull();
  if (!found) throw new DataServiceUnavailableError('/screener/facets');
  return found;
}

/** The sector report as newline-delimited JSON events (`application/x-ndjson`), one per chapter as it finishes. */
async function handlePOST(request: Request): Promise<Response> {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail('Say which theme or sector to research (2 to 80 characters).', 422);

  const aiConfig = await getUserAiConfig(userId);
  if (!aiConfig) return fail('no_ai_key', 400, { hint: 'Add your AI provider key in Settings.' });

  const inputs = await gatherSectorInputs(parsed.data.theme, { facets, page: runScreenerPage });
  if (!inputs) return fail(`No listed theme or sector matches "${parsed.data.theme}". Pick one from the suggestions.`, 404);

  const release = tryAcquireReportSlot(userId);
  if (!release) return reportBusyResponse();
  const abort = new AbortController();
  return ndjsonResponse(
    withReportRelease(runSectorReport(inputs, liveSectorDeps(aiConfig, userId, AbortSignal.any([request.signal, abort.signal]))), release),
    abort
  );
}

export const POST = withRateLimit(answerOutages(handlePOST), 'report');
