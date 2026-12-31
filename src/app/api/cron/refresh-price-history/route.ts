import { NextResponse } from 'next/server';
import { pausedJob } from '@/lib/costs/pausedJob';
import { PRICE_REFRESH_SOURCE, runPriceHistoryRefresh } from '@/lib/portfolio/priceRefreshJob';
import { authorizeCronOrSelfHost } from '@/lib/security/cronAuth';
import { logEvent } from '@/lib/system/eventLog';

// Daily refresh of stored price history for held stocks (#1073), so the first portfolio view after a long gap shows
// recent history. Called by `.github/workflows/refresh-price-history.yml` with `Authorization: Bearer <CRON_SECRET>`.
// Returns counts only.

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function handle(request: Request) {
  const auth = authorizeCronOrSelfHost(request, process.env.CRON_SECRET);
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const paused = await pausedJob(PRICE_REFRESH_SOURCE);
  if (paused) return paused;

  try {
    const summary = await runPriceHistoryRefresh();
    // Nothing got through: answer with an error so the scheduled workflow run fails and is seen.
    if (summary.failed > 0 && summary.refreshed === 0) {
      return NextResponse.json({ success: false, data: summary, error: 'No price history could be refreshed' }, { status: 502 });
    }
    return NextResponse.json({ success: true, data: summary });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown error';
    await logEvent({ level: 'error', source: PRICE_REFRESH_SOURCE, message: `Price history refresh failed: ${message}` });
    return NextResponse.json({ success: false, error: 'Price history refresh failed' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
