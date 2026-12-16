import { NextResponse } from 'next/server';
import { isAdminUser } from '@/lib/auth/admin';
import { getCurrentUserId } from '@/lib/currentUserId';
import { controlsPatchSchema, updateControls } from '@/lib/costs/controls';
import { buildCostReport } from '@/lib/costs/report';
import { logEvent } from '@/lib/system/eventLog';

// The operator's cost dashboard and kill switches (#577, ADR 0106). Admin session only; access tokens are refused.

export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ success: false, data: null, error }, { status });

async function refuse() {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return fail('Not authenticated', 401);
  return isAdminUser(userId) ? null : fail('Forbidden', 403);
}

export async function GET() {
  const refused = await refuse();
  if (refused) return refused;
  try {
    return NextResponse.json({ success: true, data: await buildCostReport(), error: null });
  } catch (err) {
    console.error('[costs] could not build the report', err);
    return fail('Could not load the cost figures. Try again.', 503);
  }
}

export async function PATCH(request: Request) {
  const refused = await refuse();
  if (refused) return refused;
  const parsed = controlsPatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail('Invalid cost controls', 422);
  try {
    const controls = await updateControls(parsed.data);
    await logEvent({ level: 'warn', source: 'costs', message: 'Cost controls changed', meta: { ...parsed.data } });
    return NextResponse.json({ success: true, data: controls, error: null });
  } catch (err) {
    console.error('[costs] could not save the controls', err);
    return fail('Could not save. Nothing was changed.', 503);
  }
}
