import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { listUsage } from '@/lib/costs/ledger';
import { daysAgo, sumUsage } from '@/lib/costs/report';
import { logEvent } from '@/lib/system/eventLog';

// The signed-in user's own model usage over 30 days (#577). Never anyone else's.

export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });
  try {
    // A self-host's env key is counted as the operator's, so it is not repeated here.
    const rows = (await listUsage(daysAgo(29), userId)).filter((r) => r.metric === 'aiCall');
    return NextResponse.json({ success: true, data: { days: 30, ...sumUsage(rows) }, error: null });
  } catch (err) {
    await logEvent({
      level: 'error',
      source: 'costs',
      message: 'Could not read user usage',
      meta: { error: err instanceof Error ? err.message : String(err) },
    });
    return NextResponse.json({ success: false, data: null, error: 'Could not load your usage.' }, { status: 503 });
  }
}
