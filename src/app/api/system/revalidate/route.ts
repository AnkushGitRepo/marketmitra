import { revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import { isAdminUser } from '@/lib/auth/admin';
import { revalidateRequestSchema, tagsToExpire } from '@/lib/cache/dataCache';
import { getCurrentUserId } from '@/lib/currentUserId';
import { authorizeCron } from '@/lib/security/cronAuth';
import { logEvent } from '@/lib/system/eventLog';

// Clear the app's cache of data-service responses on demand (#523, ADR 0096).
//
// The app caches every call to the data service for 5 minutes to 24 hours. After fixing data in the service
// (or deleting wrong rows) the old answer would otherwise be served until that timer ends. This expires
// tagged entries so the next request fetches fresh data from the service.
//
// Two ways in, nothing else:
//   - a signed-in admin (the "Clear cached data" control on /system; hosted: ADMIN_USER_IDS, self-host: the
//     single local user), or
//   - `Authorization: Bearer <CRON_SECRET>` (the `clear-data-cache` workflow, so an agent can run it with
//     `gh workflow run` without ever seeing the secret).
// A personal access token never works here (the proxy blocks the path and `allowPat: false` below).
//
// It only expires tags: it cannot read, write or delete data, and it does not make the data service
// re-scrape anything (that has its own staleness window). Prefer a symbol over a broad tag: `fundamentals`
// sends every next request straight to the data service.

export const dynamic = 'force-dynamic';

const SOURCE = 'system:revalidate';
const NOTE =
  'Expired the app cache only. The next request fetches from the data service, which keeps its own copy and refreshes it on its own schedule.';

// `actor` is what the event log records: the operator's user id, or 'cron' for the bearer.
async function authorize(request: Request): Promise<{ ok: true; actor: string } | { ok: false; response: NextResponse }> {
  // A bearer header means a machine caller: it is checked as one and never falls back to the session.
  if (/^bearer\s/i.test(request.headers.get('authorization') ?? '')) {
    const auth = authorizeCron(request, process.env.CRON_SECRET);
    if (!auth.ok) {
      return { ok: false, response: NextResponse.json({ success: false, error: auth.error }, { status: auth.status }) };
    }
    return { ok: true, actor: 'cron' };
  }

  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) {
    return { ok: false, response: NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 }) };
  }
  if (!isAdminUser(userId)) {
    return { ok: false, response: NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 }) };
  }
  return { ok: true, actor: userId };
}

export async function POST(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Body must be JSON: {"symbol":"TCS"} or {"tag":"ipos"}' }, { status: 400 });
  }
  const parsed = revalidateRequestSchema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => i.message).join('; ');
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }

  const tags = tagsToExpire(parsed.data);
  for (const tag of tags) revalidateTag(tag, { expire: 0 });

  // The clear has already happened; a down event log must not turn it into an error.
  try {
    await logEvent({ level: 'info', source: SOURCE, message: `Cleared cached data: ${tags.join(', ')}`, meta: { tags, by: auth.actor } });
  } catch {
    // Best effort, same as the other operator events.
  }

  return NextResponse.json({ success: true, data: { cleared: tags, note: NOTE } });
}
