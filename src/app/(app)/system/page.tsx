import { notFound } from 'next/navigation';
import { getCurrentUserId } from '@/lib/currentUserId';
import { isAdminUser } from '@/lib/auth/admin';
import { getSystemStatus } from '@/lib/system/health';
import { listEvents } from '@/lib/system/eventLog';
import { SystemPageClient } from './SystemPageClient';

export const dynamic = 'force-dynamic';

export default async function SystemPage() {
  // Operator-only: anyone else (signed out, or a regular hosted user) gets a plain 404 so the page's
  // existence is not advertised. Self-host: the single local user is the admin (see isAdminUser).
  const userId = await getCurrentUserId();
  if (!isAdminUser(userId)) notFound();

  const status = await getSystemStatus();

  let events: Awaited<ReturnType<typeof listEvents>> = [];
  let logsUnavailable = false;
  try {
    events = await listEvents({ limit: 50 });
  } catch (err) {
    // Render the shell rather than 500, and let the log table say it could not be read.
    console.error('[system] could not read the event log', err instanceof Error ? err.message : 'unknown error');
    logsUnavailable = true;
  }

  return <SystemPageClient initialStatus={status} initialEvents={events} initialLogsUnavailable={logsUnavailable} canViewLogs />;
}
