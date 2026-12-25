import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { listScenarios, saveScenario } from '@/lib/portfolio/scenarioStore';
import { MAX_SCENARIOS, scenarioInputSchema } from '@/lib/portfolio/scenarios';

export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ success: false, data: null, error }, { status });

export async function GET() {
  const userId = await getCurrentUserId({ allowPat: true });
  if (!userId) return fail('Not authenticated', 401);
  try {
    return NextResponse.json({ success: true, data: await listScenarios(userId), error: null });
  } catch (err) {
    console.error('[what-if] list failed', err);
    return fail('Could not load your saved scenarios.', 500);
  }
}

/** Saves a scenario; the same name replaces the earlier one. */
export async function PUT(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);
  const parsed = scenarioInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Invalid input', 422);
  try {
    const scenario = await saveScenario(userId, parsed.data);
    if (!scenario) return fail(`You can keep ${MAX_SCENARIOS} scenarios. Delete one first.`, 409);
    return NextResponse.json({ success: true, data: scenario, error: null });
  } catch (err) {
    console.error('[what-if] save failed', err);
    return fail('Could not save this scenario.', 500);
  }
}
