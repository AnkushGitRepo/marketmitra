import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import {
  MAX_EXPERIENCE_RULES,
  MAX_REFLECTIONS_PER_DAY,
  checkNewExperienceRule,
} from '@/lib/mitra-harness/experience/rules';
import { experienceCreateSchema } from '@/lib/mitra-harness/experience/schema';
import { liveExperienceStore } from '@/lib/mitra-harness/experience/store';
import { withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

/** Lists learned workflow/tool habits for the caller along with today's reflection usage count. */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);
  try {
    const day = new Date().toISOString().slice(0, 10);
    const [items, reflectionsToday] = await Promise.all([
      liveExperienceStore.list(userId),
      liveExperienceStore.countToday(userId, day),
    ]);
    return NextResponse.json({
      success: true,
      data: { items, reflectionsToday, dailyCap: MAX_REFLECTIONS_PER_DAY },
    });
  } catch {
    return fail('Could not load your learned habits. Please try again.', 500);
  }
}

/** Manually adds a workflow or format habit for Mitra to follow. */
async function handlePOST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);
  const parsed = experienceCreateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message ?? 'Provide a trigger and short rule.', 422);
  }
  try {
    const existing = await liveExperienceStore.list(userId);
    const check = checkNewExperienceRule({ trigger: parsed.data.trigger, rule: parsed.data.rule }, existing);
    if (!check.ok) {
      const status = check.reason.includes(`(${MAX_EXPERIENCE_RULES})`) ? 409 : 422;
      return fail(check.reason, status);
    }
    const saved = check.duplicateOf
      ? await liveExperienceStore.update(userId, check.duplicateOf, {
          scope: parsed.data.scope,
          trigger: check.trigger,
          rule: check.rule,
        })
      : await liveExperienceStore.add(userId, {
          scope: parsed.data.scope,
          trigger: check.trigger,
          rule: check.rule,
          evidence: 'thumbs_down',
        });
    if (!saved) return fail(`Learned habit limit reached (${MAX_EXPERIENCE_RULES}).`, 409);
    return NextResponse.json({ success: true, data: saved }, { status: check.duplicateOf ? 200 : 201 });
  } catch {
    return fail('Could not save that habit. Please try again.', 500);
  }
}

/** Removes all learned habits for the caller. */
async function handleDELETE() {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);
  try {
    return NextResponse.json({ success: true, data: { removed: await liveExperienceStore.removeAll(userId) } });
  } catch {
    return fail('Could not clear learned habits. Please try again.', 500);
  }
}

export const POST = withRateLimit(handlePOST, 'default');
export const DELETE = withRateLimit(handleDELETE, 'default');
