import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { isEncKeyConfigured } from '@/lib/crypto';
import { validateAiKey } from '@/lib/ai/generate';
import {
  MAX_KEY_LABEL_LENGTH,
  findUserAiKey,
  removeUserAiKey,
  updateUserAiKey,
} from '@/lib/ai/keyVault';
import { MAX_MODEL_ID_LENGTH, isValidModelId } from '@/lib/ai/providers';
import { validationMessage } from '@/lib/validation/message';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    label: z.string().trim().min(1).max(MAX_KEY_LABEL_LENGTH).optional(),
    model: z
      .string()
      .trim()
      .max(MAX_MODEL_ID_LENGTH)
      .refine(isValidModelId, 'Model id contains invalid characters')
      .nullable()
      .optional(),
    isEnabled: z.boolean().optional(),
    priority: z.number().int().min(1).max(100).optional(),
    apiKey: z.string().trim().min(10).max(400).optional(),
    clearCooldown: z.boolean().optional(),
  })
  .strict();

export async function PATCH(request: Request, ctx: Ctx) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });

  const { id } = await ctx.params;
  const body = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, data: null, error: validationMessage(parsed.error) }, { status: 422 });
  }

  if (parsed.data.apiKey !== undefined) {
    if (!isEncKeyConfigured()) {
      return NextResponse.json(
        { success: false, data: null, error: 'This deployment has no SETTINGS_ENC_KEY set, so keys cannot be stored.' },
        { status: 503 }
      );
    }
    const existing = await findUserAiKey(userId, id);
    if (!existing) {
      return NextResponse.json({ success: false, data: null, error: 'Key not found' }, { status: 404 });
    }
    const check = await validateAiKey({
      provider: existing.provider,
      apiKey: parsed.data.apiKey,
      model: parsed.data.model === undefined ? existing.model : parsed.data.model,
    });
    if (!check.ok) {
      return NextResponse.json({ success: false, data: null, error: check.error }, { status: 400 });
    }
  }

  const updated = await updateUserAiKey(userId, id, parsed.data);
  if (!updated) return NextResponse.json({ success: false, data: null, error: 'Key not found' }, { status: 404 });
  return NextResponse.json({ success: true, data: updated });
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });

  const { id } = await ctx.params;
  const removed = await removeUserAiKey(userId, id);
  if (!removed) return NextResponse.json({ success: false, data: null, error: 'Key not found' }, { status: 404 });
  return NextResponse.json({ success: true, data: { id } });
}
