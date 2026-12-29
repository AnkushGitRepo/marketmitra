import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { getAvailableModelsForUser } from '@/lib/ai/modelRouter';
import { logEvent } from '@/lib/system/eventLog';

export const dynamic = 'force-dynamic';

/** Lists Auto + grouped available models across the user's active BYO API keys. */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });

  try {
    return NextResponse.json({ success: true, data: await getAvailableModelsForUser(userId) });
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    void logEvent({ level: 'error', source: 'api:mitra/models', message: `Model list failed: ${detail.slice(0, 400)}` });
    return NextResponse.json({ success: false, data: null, error: 'Could not load your models. Please try again.' }, { status: 500 });
  }
}
