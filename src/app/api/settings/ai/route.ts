import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { isEncKeyConfigured } from '@/lib/crypto';
import { validateAiKey } from '@/lib/ai/generate';
import {
  addUserAiKey,
  clearAllUserAiKeys,
  listUserAiKeys,
  updateUserAiKey,
  type UserAiKeyView,
} from '@/lib/ai/keyVault';
import { AI_PROVIDER_IDS } from '@/lib/ai/providerCatalog';
import { MAX_MODEL_ID_LENGTH, isValidModelId } from '@/lib/ai/providers';
import { getAiSettingsView, type AiSettingsView } from '@/lib/userSettings';
import { validationMessage } from '@/lib/validation/message';

const putSchema = z.object({
  provider: z.enum(AI_PROVIDER_IDS),
  apiKey: z.string().trim().min(10).max(400),
  model: z.string().trim().max(MAX_MODEL_ID_LENGTH).refine(isValidModelId, 'Model id contains invalid characters').optional(),
});

function toLegacyView(key: UserAiKeyView): AiSettingsView {
  return {
    provider: key.provider,
    model: key.model,
    keyHint: key.maskedKey.slice(-4),
    updatedAt: new Date(key.updatedAt),
  };
}

export async function GET() {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  const keys = await listUserAiKeys(userId).catch(() => []);
  const primary = keys.find((k) => k.isEnabled) ?? keys[0];
  const view = primary ? toLegacyView(primary) : await getAiSettingsView(userId).catch(() => null);
  return NextResponse.json({ success: true, data: view, meta: { encConfigured: isEncKeyConfigured() } });
}

export async function PUT(request: Request) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  if (!isEncKeyConfigured()) {
    return NextResponse.json(
      { success: false, error: 'This deployment has no SETTINGS_ENC_KEY set, so keys cannot be stored.' },
      { status: 503 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: validationMessage(parsed.error) }, { status: 422 });
  }
  const { provider, apiKey, model } = parsed.data;

  const check = await validateAiKey({ provider, apiKey, model: model ?? null });
  if (!check.ok) {
    return NextResponse.json({ success: false, error: check.error }, { status: 400 });
  }

  // A failed list must not read as "no keys yet": that would add a duplicate for the same provider.
  let saved: UserAiKeyView | null;
  try {
    const existing = await listUserAiKeys(userId);
    const matching = existing.find((k) => k.provider === provider);
    saved = matching
      ? await updateUserAiKey(userId, matching.id, { apiKey, model: model ?? null, isEnabled: true })
      : await addUserAiKey(userId, { provider, apiKey, model: model ?? null });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Could not save the key.' },
      { status: 400 }
    );
  }
  const view = saved ? toLegacyView(saved) : null;
  return NextResponse.json({ success: true, data: view });
}

export async function DELETE() {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  await clearAllUserAiKeys(userId);
  return NextResponse.json({ success: true, data: null });
}
