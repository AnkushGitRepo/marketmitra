import { pausedJob } from '@/lib/costs/pausedJob';
import { NextResponse } from 'next/server';
import { authorizeCronOrSelfHost } from '@/lib/security/cronAuth';
import { evaluateAlerts } from '@/lib/alerts/evaluate';
import { isNseSession } from '@/lib/alerts/marketHours';
import { logPublicRunEvent } from '@/lib/system/runHistory';

const SOURCE = 'cron:evaluate-alerts';

// The alert-evaluation entry point (ADR 0014 §3). Invoked by Vercel Cron
// (which issues a GET and, when CRON_SECRET is set, an
// `Authorization: Bearer <CRON_SECRET>` header) and by self-hosters' own
// schedulers hitting the same URL with the same header. Not session auth.

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handle(request: Request) {
  const auth = authorizeCronOrSelfHost(request, process.env.CRON_SECRET);
  if (!auth.ok) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }
  const paused = await pausedJob('cron:evaluate-alerts');
  if (paused) return paused;

  const url = new URL(request.url);
  const force = url.searchParams.get('force') === '1' || url.searchParams.get('force') === 'true';
  const now = new Date();

  if (!force && !isNseSession(now)) {
    return NextResponse.json({
      success: true,
      data: { ran: false, reason: 'outside NSE trading session', at: now.toISOString() },
    });
  }

  const started = Date.now();
  try {
    const summary = await evaluateAlerts(now);
    await logPublicRunEvent({
      level: 'info',
      source: SOURCE,
      message: 'Alert evaluation completed',
      durationMs: Date.now() - started,
      meta: { ...summary },
    });
    return NextResponse.json({ success: true, data: { ran: true, at: now.toISOString(), ...summary } });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'evaluation failed';
    await logPublicRunEvent({
      level: 'error',
      source: SOURCE,
      message: `Alert evaluation failed: ${errorMessage}`,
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
