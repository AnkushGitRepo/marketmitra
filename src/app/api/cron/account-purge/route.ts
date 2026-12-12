import { NextResponse } from 'next/server';
import { realAccountDeps } from '@/lib/account/deps';
import { purgeDueAccounts } from '@/lib/account/service';
import { authorizeCron } from '@/lib/security/cronAuth';

// Daily job (`.github/workflows/account-purge.yml`): permanently erases accounts whose 30-day deletion grace period
// has passed (#535, ADR 0097). Machine-to-machine: bearer CRON_SECRET in every environment. Returns counts only.

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Accounts erased per run; a backlog is cleared over the next runs. */
const BATCH_LIMIT = 25;

async function handle(request: Request) {
  const auth = authorizeCron(request, process.env.CRON_SECRET);
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const summary = await purgeDueAccounts(realAccountDeps(), BATCH_LIMIT);
  return NextResponse.json({ success: true, data: summary });
}

export const GET = handle;
export const POST = handle;
