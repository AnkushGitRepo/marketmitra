import { after, NextResponse } from 'next/server';
import { MAX_TOOL_STEPS } from '@/lib/mitra-chat/limits';
import type { UIMessage } from 'ai';
import { getUserAiConfig } from '@/lib/ai/userAiConfig';
import { getCurrentUserId } from '@/lib/currentUserId';
import { getConversation, loadMessages } from '@/lib/mitra-chat/conversations';
import { reflectContrastiveTurn } from '@/lib/mitra-harness/experience/reflector';
import { liveExperienceStore } from '@/lib/mitra-harness/experience/store';
import { parseFeedbackInput } from '@/lib/mitra-harness/feedback';
import { liveFeedbackStore } from '@/lib/mitra-harness/feedbackStore';
import { extractToolOutcomes } from '@/lib/mitra-harness/ledger';
import { verifyFromParts } from '@/lib/mitra-harness/verify';
import { getPreferences } from '@/lib/preferences/store';
import { withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };


const err = (error: string, status: number) => NextResponse.json({ success: false, data: null, error }, { status });

function textOf(message: UIMessage | undefined): string {
  if (!message) return '';
  return message.parts
    .filter((p): p is Extract<UIMessage['parts'][number], { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim();
}

function scheduleBackground(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    // Outside a Next.js request scope (e.g. direct unit tests), run fire-and-forget.
    void task();
  }
}

export async function GET(_request: Request, { params }: Ctx) {
  const userId = await getCurrentUserId();
  if (!userId) return err('Not authenticated', 401);
  const { id } = await params;
  const conversation = await getConversation(userId, id);
  if (!conversation) return err('Conversation not found', 404);
  const items = await liveFeedbackStore.listByConversation(userId, id);
  return NextResponse.json({ success: true, data: items, error: null });
}

async function handlePOST(request: Request, ctx?: unknown) {
  const userId = await getCurrentUserId();
  if (!userId) return err('Not authenticated', 401);
  const { id } = await (ctx as Ctx).params;
  const conversation = await getConversation(userId, id);
  if (!conversation) return err('Conversation not found', 404);

  const raw = await request.json().catch(() => null);
  const parsed = parseFeedbackInput(raw);
  if (!parsed.ok) return err(parsed.error, 422);

  try {
    const messages = await loadMessages(userId, id);
    const targetIdx = messages.findIndex((m) => m.id === parsed.data.messageId);
    if (targetIdx < 0) return err('Message not found in conversation', 404);

    const saved = await liveFeedbackStore.upsert(userId, id, parsed.data);

    if (parsed.data.rating === 'down') {
      const { tags, note } = parsed.data;
      scheduleBackground(async () => {
        try {
          const [prefs, aiConfig] = await Promise.all([getPreferences(userId), getUserAiConfig(userId)]);
          if (!prefs.chat.adaptiveLearning || !aiConfig) return;
          const assistantMsg = messages[targetIdx];
          const userMsg = targetIdx > 0 ? [...messages.slice(0, targetIdx)].reverse().find((m) => m.role === 'user') : undefined;
          const hasAttachments = messages.slice(Math.max(0, targetIdx - 4), targetIdx + 1).some((m) => m.parts.some((p) => p.type === 'file'));
          const toolCalls = assistantMsg ? extractToolOutcomes(assistantMsg.parts) : [];
          const verification = assistantMsg
            ? verifyFromParts(assistantMsg.parts, {
                promptMode: 'guarded',
                toolCalls,
                stepsCount: Math.max(1, toolCalls.length),
                maxSteps: MAX_TOOL_STEPS,
                aborted: false,
              })
            : { passed: true, issues: [] };

          await reflectContrastiveTurn(
            {
              userId,
              aiConfig,
              adaptiveLearningEnabled: true,
              advisorToolsOnly: false,
              hasAttachments,
              evidence: 'thumbs_down',
              userQuestion: textOf(userMsg) || 'Mitra conversation reply',
              toolCalls,
              stepsCount: Math.max(1, toolCalls.length),
              maxSteps: MAX_TOOL_STEPS,
              verification,
              feedbackTags: tags,
              feedbackNote: note,
            },
            { store: liveExperienceStore }
          );
        } catch {
          /* best-effort background reflection */
        }
      });
    }

    return NextResponse.json({ success: true, data: saved, error: null });
  } catch {
    return err('Could not save feedback. Please try again.', 500);
  }
}

export const POST = withRateLimit(handlePOST, 'ai');
