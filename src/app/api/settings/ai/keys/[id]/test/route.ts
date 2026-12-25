import { NextResponse } from 'next/server';
import { withRateLimit } from '@/lib/rateLimit';
import { getCurrentUserId } from '@/lib/currentUserId';
import { validateAiKey } from '@/lib/ai/generate';
import {
  findUserAiKey,
  getUserAiKeySecretById,
  listUserAiKeys,
  markKeyHealthy,
  markKeyInvalid,
} from '@/lib/ai/keyVault';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Ctx = { params: Promise<{ id: string }> };

async function handlePOST(_request: Request, ctx?: unknown) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });

  const { id } = await (ctx as Ctx).params;
  const secret = await getUserAiKeySecretById(userId, id).catch(() => null);
  if (!secret) {
    if (await findUserAiKey(userId, id)) {
      return NextResponse.json(
        { success: false, data: null, error: 'This saved key can no longer be read. Edit it and enter it again.' },
        { status: 409 }
      );
    }
    return NextResponse.json({ success: false, data: null, error: 'Key not found' }, { status: 404 });
  }

  const started = performance.now();
  const check = await validateAiKey({ provider: secret.provider, apiKey: secret.apiKey, model: secret.model });
  const latencyMs = Math.round(performance.now() - started);

  if (!check.ok) {
    if (/^That API key was rejected/.test(check.error)) {
      await markKeyInvalid(userId, id).catch(() => undefined);
    }
    const views = await listUserAiKeys(userId).catch(() => []);
    const view = views.find((v) => v.id === id) ?? null;
    return NextResponse.json(
      { success: false, error: check.error, data: { provider: secret.provider, latencyMs, view } },
      { status: 400 }
    );
  }

  await markKeyHealthy(userId, id).catch(() => undefined);
  const views = await listUserAiKeys(userId).catch(() => []);
  const view = views.find((v) => v.id === id) ?? null;
  return NextResponse.json({
    success: true,
    data: { provider: secret.provider, model: secret.model, latencyMs, view },
  });
}

export const POST = withRateLimit(handlePOST, 'ai');
