import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { checkNewExperienceRule } from '@/lib/mitra-harness/experience/rules';
import { experiencePatchSchema } from '@/lib/mitra-harness/experience/schema';
import { liveExperienceStore } from '@/lib/mitra-harness/experience/store';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

/** Pauses, resumes, or edits one learned habit owned by the caller. */
export async function PATCH(request: Request, { params }: Ctx) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);
  const { id } = await params;
  const parsed = experiencePatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message ?? 'Invalid habit update.', 422);
  }
  try {
    const existing = await liveExperienceStore.list(userId);
    const current = existing.find((r) => r.id === id);
    if (!current) return fail('Learned habit not found', 404);

    let trigger = parsed.data.trigger;
    let rule = parsed.data.rule;
    if (trigger !== undefined || rule !== undefined) {
      const check = checkNewExperienceRule(
        { trigger: trigger ?? current.trigger, rule: rule ?? current.rule },
        existing.filter((r) => r.id !== id)
      );
      if (!check.ok) return fail(check.reason, 422);
      trigger = check.trigger;
      rule = check.rule;
    }

    const updated = await liveExperienceStore.update(userId, id, {
      scope: parsed.data.scope,
      trigger,
      rule,
      status: parsed.data.status,
    });
    return updated ? NextResponse.json({ success: true, data: updated }) : fail('Learned habit not found', 404);
  } catch {
    return fail('Could not update that habit. Please try again.', 500);
  }
}

/** Deletes one learned habit owned by the caller. */
export async function DELETE(_request: Request, { params }: Ctx) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);
  const { id } = await params;
  try {
    const removed = await liveExperienceStore.remove(userId, id);
    return removed ? NextResponse.json({ success: true, data: { id } }) : fail('Learned habit not found', 404);
  } catch {
    return fail('Could not delete that habit. Please try again.', 500);
  }
}
