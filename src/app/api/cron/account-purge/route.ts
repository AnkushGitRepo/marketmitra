import { NextResponse } from 'next/server';
import { realAccountDeps } from '@/lib/account/deps';
import { sendDeletionReminders } from '@/lib/account/reminders';
import { purgeDueAccounts } from '@/lib/account/service';
import { authorizeCron } from '@/lib/security/cronAuth';

// Daily job (`.github/workflows/account-purge.yml`): permanently erases accounts whose 30-day deletion grace period
// has passed (#535, ADR 0097), then reminds those whose date is near (#738). Machine-to-machine: bearer CRON_SECRET in
// every environment. Returns counts only.

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Accounts erased per run; a backlog is cleared over the next runs. */
const BATCH_LIMIT = 25;
const REMINDER_BATCH_LIMIT = 100;

async function handle(request: Request) {
  const auth = authorizeCron(request, process.env.CRON_SECRET);
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const deps = realAccountDeps();
  const startedAt = deps.now();
  const summary = await purgeDueAccounts(deps, BATCH_LIMIT);
  // The erasure is the job's duty; a failed reminder pass must not report it as failed.
  const reminded = await sendDeletionReminders(deps, REMINDER_BATCH_LIMIT, startedAt).catch(async () => {
    await deps.log({ level: 'warn', message: 'Deletion reminders could not be sent; the next run tries again.' });
    return 0;
  });
  return NextResponse.json({ success: true, data: { ...summary, reminded } });
}

export const GET = handle;
export const POST = handle;
