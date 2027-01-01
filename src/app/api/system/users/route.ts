import { NextResponse } from 'next/server';
import { toCsv } from '@/lib/admin/userPeople';
import { loadUserReport } from '@/lib/admin/userStatsLoad';
import { isAdminUser } from '@/lib/auth/admin';
import { getCurrentUserId } from '@/lib/currentUserId';
import { isHosted } from '@/lib/deployment-mode';
import { recordAdminAction } from '@/lib/system/adminAudit';
import { logEvent } from '@/lib/system/eventLog';

// The operator's view of who uses the app (#652, ADR 0116): counts and dates only, derived from Clerk and data we already keep. Admin
// session only (access tokens are refused), hosted only; it changes nothing, and a CSV download is written to the event log. `?format=csv` downloads the whole people table; `?refresh=1` skips
// the five-minute cache.

export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ success: false, data: null, error }, { status });

export async function GET(request: Request) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return fail('Not authenticated', 401);
  if (!isAdminUser(userId)) return fail('Forbidden', 403);
  if (!isHosted()) return fail('User figures exist only on the hosted site; a self-hosted install has one user.', 404);

  const params = new URL(request.url).searchParams;
  try {
    const report = await loadUserReport({ refresh: params.get('refresh') === '1' });
    if (params.get('format') === 'csv') {
      // The one way personal data leaves the console, so it is recorded (#733).
      await logEvent({ level: 'info', source: 'system:users', message: 'Exported the people table as CSV', meta: { by: userId, rows: report.people.length } });
      await recordAdminAction({ by: userId, action: 'users_csv_export', meta: { rows: report.people.length } });
      return new NextResponse(toCsv(report.people), {
        status: 200,
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="marketmitra-users-${report.asOf.slice(0, 10)}.csv"`,
          'cache-control': 'no-store',
        },
      });
    }
    return NextResponse.json({ success: true, data: report, error: null }, { headers: { 'cache-control': 'no-store' } });
  } catch (err) {
    console.error('[users] could not build the report', err);
    return fail('Could not load the user figures. Try again.', 503);
  }
}
