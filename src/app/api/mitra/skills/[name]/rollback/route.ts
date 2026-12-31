import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { rollbackUserSkill } from '@/lib/mitra-skills/skillStore';
import { validationMessage } from '@/lib/validation/message';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ name: string }> };

const bodySchema = z.object({
  version: z.number().int().min(1).optional(),
});

export async function POST(request: Request, ctx: Ctx) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });

  const { name } = await ctx.params;
  const raw = await request.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return NextResponse.json({ success: false, data: null, error: validationMessage(parsed.error) }, { status: 422 });
  }

  const rolled = await rollbackUserSkill(userId, name, parsed.data.version);
  if (!rolled) {
    return NextResponse.json(
      { success: false, data: null, error: 'No prior version available to roll back.' },
      { status: 404 }
    );
  }
  return NextResponse.json({ success: true, data: rolled });
}
