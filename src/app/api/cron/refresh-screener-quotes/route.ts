import { revalidateTag } from 'next/cache';
import { pausedJob } from '@/lib/costs/pausedJob';
import { NextResponse } from 'next/server';
import { authorizeCronOrSelfHost } from '@/lib/security/cronAuth';
import { LowQuoteCoverageError, refreshScreenerQuotes } from '@/lib/screener/bulkQuotes';
import { logEvent } from '@/lib/system/eventLog';

const SOURCE = 'cron:refresh-screener-quotes';
const DEFAULT_FUNDAMENTALS_API_URL = 'http://localhost:8420';

// Daily bulk price refresh for the screener (ADR 0033, 0066): quotes the whole NSE
// universe, main board and SME, from Yahoo in 100-symbol chunks (~32 requests) and posts
// market cap / price / P/E / P/B / dividend yield to fundamentals-api. Invoked
// by the `refresh-screener-quotes` GitHub Actions schedule with
// `Authorization: Bearer <CRON_SECRET>`, like the other cron routes.

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** New prices are stored: drop the app's cached screener answers (ADR 0096). */
function expireScreenerCache(): void {
  revalidateTag('screener', { expire: 0 });
}

async function handle(request: Request) {
  const auth = authorizeCronOrSelfHost(request, process.env.CRON_SECRET);
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const paused = await pausedJob('cron:refresh-screener-quotes');
  if (paused) return paused;

  const token = process.env.SCREENER_INGEST_TOKEN;
  if (!token) {
    return NextResponse.json(
      { success: false, error: 'SCREENER_INGEST_TOKEN is not configured' },
      { status: 503 }
    );
  }
  const baseUrl = (process.env.FUNDAMENTALS_API_URL ?? DEFAULT_FUNDAMENTALS_API_URL).replace(/\/$/, '');

  const started = Date.now();
  try {
    const result = await refreshScreenerQuotes({ baseUrl, token });
    expireScreenerCache();
    const ms = Date.now() - started;
    await logEvent({ level: 'info', source: SOURCE, message: 'Screener quote refresh completed', durationMs: ms, meta: { ...result } });
    return NextResponse.json({ success: true, data: { ...result, ms } });
  } catch (err) {
    // Low coverage is reported after the quotes it did get were stored.
    if (err instanceof LowQuoteCoverageError) expireScreenerCache();
    const message = err instanceof Error ? err.message : 'quote refresh failed';
    await logEvent({ level: 'error', source: SOURCE, message: `Screener quote refresh failed: ${message}`, durationMs: Date.now() - started });
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export function GET(request: Request) {
  return handle(request);
}

export function POST(request: Request) {
  return handle(request);
}
