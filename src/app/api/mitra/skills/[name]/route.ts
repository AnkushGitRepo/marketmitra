import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { MAX_SKILL_BODY_CHARS, MAX_SKILL_DESC_LENGTH, SKILL_CATEGORIES } from '@/lib/mitra-skills/skillFormat';
import { deleteUserSkill, findMergedSkill, saveUserSkill, toggleSkillEnabled } from '@/lib/mitra-skills/skillStore';
import { validationMessage } from '@/lib/validation/message';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ name: string }> };

const patchSchema = z
  .object({
    description: z.string().trim().min(10).max(MAX_SKILL_DESC_LENGTH).optional(),
    slashCommand: z.string().trim().max(32).nullable().optional(),
    category: z.enum(SKILL_CATEGORIES).optional(),
    markdownBody: z.string().trim().min(1).max(MAX_SKILL_BODY_CHARS).optional(),
    enabled: z.boolean().optional(),
    changeSummary: z.string().trim().max(200).optional(),
  })
  .strict();

export async function PATCH(request: Request, ctx: Ctx) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });

  const { name } = await ctx.params;
  const body = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, data: null, error: validationMessage(parsed.error) }, { status: 422 });
  }

  const existing = await findMergedSkill(userId, name);
  if (!existing) {
    return NextResponse.json({ success: false, data: null, error: 'Skill not found' }, { status: 404 });
  }

  const { description, slashCommand, category, markdownBody, enabled, changeSummary } = parsed.data;
  const hasContentEdit =
    description !== undefined ||
    slashCommand !== undefined ||
    category !== undefined ||
    markdownBody !== undefined;

  try {
    if (!hasContentEdit && enabled !== undefined) {
      const toggled = await toggleSkillEnabled(userId, name, enabled);
      return NextResponse.json({ success: true, data: toggled });
    }

    const updated = await saveUserSkill(userId, {
      name: existing.name,
      description: description ?? existing.description,
      slashCommand: slashCommand === undefined ? existing.slashCommand : slashCommand,
      category: category ?? existing.category,
      markdownBody: markdownBody ?? existing.markdownBody,
      enabled: enabled ?? existing.enabled,
      changeSummary,
    });
    return NextResponse.json({ success: true, data: updated });
  } catch (err) {
    return NextResponse.json(
      { success: false, data: null, error: err instanceof Error ? err.message : 'Could not update skill.' },
      { status: 422 }
    );
  }
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });

  const { name } = await ctx.params;
  const removed = await deleteUserSkill(userId, name);
  if (!removed) {
    return NextResponse.json({ success: false, data: null, error: 'Skill not found' }, { status: 404 });
  }
  return NextResponse.json({ success: true, data: { name } });
}
