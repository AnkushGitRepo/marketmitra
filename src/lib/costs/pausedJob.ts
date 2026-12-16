// The scheduled-jobs kill switch, for cron routes (#577). Call it after authorisation. The status check and the account purge
// never call it: one is how a problem is noticed, the other is a deletion promised to a user.

import { NextResponse } from 'next/server';
import { scheduledJobsStopped } from './gate';

export async function pausedJob(source: string): Promise<NextResponse | null> {
  if (!(await scheduledJobsStopped())) return null;
  const { logEvent } = await import('@/lib/system/eventLog');
  await logEvent({ level: 'warn', source, message: 'Skipped: scheduled jobs are stopped by their kill switch' });
  return NextResponse.json({ success: true, data: { skipped: 'Scheduled jobs are stopped by their kill switch.' } });
}
