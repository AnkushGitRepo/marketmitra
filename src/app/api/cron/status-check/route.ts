import { NextResponse } from 'next/server';
import { authorizeCron } from '@/lib/security/cronAuth';
import { getSystemStatus } from '@/lib/system/health';
import { logPublicRunEvent } from '@/lib/system/runHistory';

const SOURCE = 'cron:status-check';

// Scheduled infrastructure probe (every 30 min via `.github/workflows/status-check.yml`
// or a self-hoster's local cron). Calls `getSystemStatus()` to run live dependency checks
// and persist today's UTC snapshot in `systemUptimeDays`, then logs an outcome event.
// The event feeds the public run history, so only a deployment that may write that history logs it (#921).
// Machine-to-machine: bearer CRON_SECRET required in every environment.

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

async function handle(request: Request) {
  const auth = authorizeCron(request, process.env.CRON_SECRET);
  if (!auth.ok) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }

  const started = Date.now();
  const status = await getSystemStatus({ persist: true });
  const level =
    status.overall === 'down' ? 'error' : status.overall === 'degraded' ? 'warn' : 'info';

  const issueIds = status.components
    .filter((c) => c.status === 'down' || c.status === 'degraded')
    .map((c) => c.id);

  // Persist after getSystemStatus() finishes so the probe summary lands cleanly in `systemEvents`.
  await logPublicRunEvent({
    level,
    source: SOURCE,
    message:
      issueIds.length > 0
        ? `Status probe ${status.overall}: ${issueIds.join(', ')}`
        : `Status probe ${status.overall}`,
    durationMs: Date.now() - started,
    meta: {
      overall: status.overall,
      checked: status.components.filter((c) => c.status !== 'not_configured').length,
      issues: issueIds,
    },
  });

  // A down system answers 503 (body kept) so the scheduled workflow fails and the failure is visible (#730).
  return NextResponse.json(
    {
      success: status.overall !== 'down',
      data: {
        checkedAt: status.checkedAt,
        overall: status.overall,
        components: status.components,
      },
    },
    { status: status.overall === 'down' ? 503 : 200 }
  );
}

export const GET = handle;
export const POST = handle;
