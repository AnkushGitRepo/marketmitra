import { NextResponse } from 'next/server';
import { realAccountDeps } from '@/lib/account/deps';
import { accountActionSchema } from '@/lib/account/lifecycle';
import { applyAccountAction, getAccountStatus } from '@/lib/account/service';
import { getCurrentUserId } from '@/lib/currentUserId';

// Deactivate, schedule deletion or delete the signed-in user's account (#535, ADR 0097).
//
// Owner only: the user comes from the session, never from the request body (the schema rejects any extra field), and a
// personal access token is refused here and by the proxy (the path sits under /api/settings). Both deletions need
// the typed phrase, and on hosted a recent sign-in (ADR 0121). Cross-site writes and bursts are already refused by
// the proxy.

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
/** `strict`: verified in the last 10 minutes, with the second factor when the user has one. */
const REVERIFICATION = 'strict';

/** Clerk's "verify again" answer when the session has not been verified recently, else null. */
async function staleSignIn(): Promise<Response | null> {
  const { auth, reverificationErrorResponse } = await import('@clerk/nextjs/server');
  const { has } = await auth();
  if (has({ reverification: REVERIFICATION })) return null;
  const response = reverificationErrorResponse(REVERIFICATION);
  response.headers.set('Cache-Control', NO_STORE['Cache-Control']);
  return response;
}

async function owner(): Promise<string | null> {
  return getCurrentUserId({ allowPat: false });
}

export async function GET() {
  const userId = await owner();
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401, headers: NO_STORE });
  const data = await getAccountStatus(realAccountDeps(), userId);
  return NextResponse.json({ success: true, data }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const userId = await owner();
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401, headers: NO_STORE });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Send a JSON body such as {"action":"deactivate"}.' }, { status: 400, headers: NO_STORE });
  }
  const parsed = accountActionSchema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => i.message).join('; ') || 'Invalid request.';
    return NextResponse.json({ success: false, error: message }, { status: 400, headers: NO_STORE });
  }

  const deps = realAccountDeps();
  const deletes = parsed.data.action === 'delete_now' || parsed.data.action === 'schedule_deletion';
  if (deps.hosted && deletes) {
    const refused = await staleSignIn();
    if (refused) return refused;
  }

  const result = await applyAccountAction(deps, userId, parsed.data);
  if (!result.ok) return NextResponse.json({ success: false, error: result.error }, { status: result.httpStatus, headers: NO_STORE });
  const data =
    'erased' in result
      ? { status: result.status, erased: result.erased }
      : { status: result.status, daysUntilDeletion: result.daysUntilDeletion ?? null, deleteAfter: result.deleteAfter ?? null };
  return NextResponse.json({ success: true, data }, { headers: NO_STORE });
}
