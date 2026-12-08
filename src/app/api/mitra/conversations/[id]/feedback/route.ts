import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { getConversation } from '@/lib/mitra-chat/conversations';
import { parseFeedbackInput } from '@/lib/mitra-harness/feedback';
import { liveFeedbackStore } from '@/lib/mitra-harness/feedbackStore';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const err = (error: string, status: number) => NextResponse.json({ success: false, data: null, error }, { status });

export async function GET(_request: Request, { params }: Ctx) {
  const userId = await getCurrentUserId();
  if (!userId) return err('Not authenticated', 401);
  const { id } = await params;
  const conversation = await getConversation(userId, id);
  if (!conversation) return err('Conversation not found', 404);
  const items = await liveFeedbackStore.listByConversation(userId, id);
  return NextResponse.json({ success: true, data: items, error: null });
}

export async function POST(request: Request, { params }: Ctx) {
  const userId = await getCurrentUserId();
  if (!userId) return err('Not authenticated', 401);
  const { id } = await params;
  const conversation = await getConversation(userId, id);
  if (!conversation) return err('Conversation not found', 404);

  const raw = await request.json().catch(() => null);
  const parsed = parseFeedbackInput(raw);
  if (!parsed.ok) return err(parsed.error, 422);

  try {
    const saved = await liveFeedbackStore.upsert(userId, id, parsed.data);
    return NextResponse.json({ success: true, data: saved, error: null });
  } catch {
    return err('Could not save feedback. Please try again.', 500);
  }
}
