import { pausedJob } from '@/lib/costs/pausedJob';
import { NextResponse } from 'next/server';
import { authorizeCronOrSelfHost } from '@/lib/security/cronAuth';
import { ensureChunksIndexes } from '@/lib/rag/chunks';
import { indexCorpus } from '@/lib/rag/indexer';
import { logPublicRunEvent } from '@/lib/system/runHistory';

const SOURCE = 'cron:index-corpus';

// Rebuilds the shared retrieval corpus for Phase 10 (ADR 0020): pulls
// recent news, chunks + embeds it locally, upserts into `chunks` with
// `userId: null`, and prunes stale news. Invoked by the `index-corpus`
// GitHub Actions schedule (and self-hosters' own schedulers) with an
// `Authorization: Bearer <CRON_SECRET>` header — not session auth.
//
// `?indexesOnly=1` just ensures the collection + Atlas Vector Search
// indexes exist and returns — the one-time setup step for a self-host.

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function handle(request: Request) {
  const auth = authorizeCronOrSelfHost(request, process.env.CRON_SECRET);
  if (!auth.ok) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }
  const paused = await pausedJob('cron:index-corpus');
  if (paused) return paused;

  const url = new URL(request.url);

  if (url.searchParams.get('indexesOnly') === '1') {
    const result = await ensureChunksIndexes();
    return NextResponse.json({ success: true, data: { indexesOnly: true, ...result } });
  }

  const newsLimitRaw = Number(url.searchParams.get('newsLimit'));
  const newsLimit =
    Number.isFinite(newsLimitRaw) && newsLimitRaw >= 1 ? Math.min(500, Math.floor(newsLimitRaw)) : undefined;

  const started = Date.now();
  // Annual reports stay links-only unless explicitly opted back in (#1008): BSE refuses automated PDF downloads (403).
  const maxFilings = process.env.ENABLE_FILING_TEXT_EXTRACTION === '1' ? undefined : 0;
  try {
    const result = await indexCorpus({ newsLimit, maxFilings });
    const ms = Date.now() - started;
    await logPublicRunEvent({ level: 'info', source: SOURCE, message: 'Corpus index run completed', durationMs: ms, meta: { ...result } });
    return NextResponse.json({
      success: true,
      data: { ...result, ms },
    });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'indexing failed';
    await logPublicRunEvent({
      level: 'error',
      source: SOURCE,
      message: `Corpus index run failed: ${errorMessage}`,
      durationMs: Date.now() - started,
    });
    return NextResponse.json({ success: false, error: errorMessage }, { status: 500 });
  }
}

export function GET(request: Request) {
  return handle(request);
}

export function POST(request: Request) {
  return handle(request);
}
