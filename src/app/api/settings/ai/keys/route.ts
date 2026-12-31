import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withRateLimit } from '@/lib/rateLimit';
import { getCurrentUserId } from '@/lib/currentUserId';
import { isEncKeyConfigured } from '@/lib/crypto';
import { validateAiKey } from '@/lib/ai/generate';
import {
  MAX_KEY_LABEL_LENGTH,
  MAX_KEYS_PER_USER,
  addUserAiKey,
  listUserAiKeys,
  reorderUserAiKeys,
} from '@/lib/ai/keyVault';
import { AI_PROVIDER_IDS } from '@/lib/ai/providerCatalog';
import { MAX_MODEL_ID_LENGTH, isValidModelId } from '@/lib/ai/providers';
import { validationMessage } from '@/lib/validation/message';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const createSchema = z.object({
  provider: z.enum(AI_PROVIDER_IDS),
  label: z.string().trim().max(MAX_KEY_LABEL_LENGTH).optional(),
  apiKey: z.string().trim().min(10).max(400),
  model: z
    .string()
    .trim()
    .max(MAX_MODEL_ID_LENGTH)
    .refine(isValidModelId, 'Model id contains invalid characters')
    .optional(),
});

const reorderSchema = z.object({
  orderedIds: z.array(z.string().trim().min(1).max(64)).min(1).max(MAX_KEYS_PER_USER),
});

export async function GET() {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });
  const keys = await listUserAiKeys(userId).catch(() => []);
  return NextResponse.json({ success: true, data: keys, meta: { encConfigured: isEncKeyConfigured() } });
}

async function handlePOST(request: Request) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });
  if (!isEncKeyConfigured()) {
    return NextResponse.json(
      { success: false, data: null, error: 'This deployment has no SETTINGS_ENC_KEY set, so keys cannot be stored.' },
      { status: 503 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, data: null, error: validationMessage(parsed.error) }, { status: 422 });
  }
  const { provider, label, apiKey, model } = parsed.data;

  const check = await validateAiKey({ provider, apiKey, model: model ?? null });
  if (!check.ok) {
    return NextResponse.json({ success: false, data: null, error: check.error }, { status: 400 });
  }

  try {
    const created = await addUserAiKey(userId, { provider, label, apiKey, model: model ?? null });
    return NextResponse.json({ success: true, data: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { success: false, data: null, error: err instanceof Error ? err.message : 'Could not save key.' },
      { status: 400 }
    );
  }
}

export const POST = withRateLimit(handlePOST, 'ai');

export async function PATCH(request: Request) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = reorderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, data: null, error: validationMessage(parsed.error) }, { status: 422 });
  }

  const reordered = await reorderUserAiKeys(userId, parsed.data.orderedIds);
  return NextResponse.json({ success: true, data: reordered });
}
