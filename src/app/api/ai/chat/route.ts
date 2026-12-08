import { NextResponse } from 'next/server';
import { withRateLimit } from '@/lib/rateLimit';
import { z } from 'zod';
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  safeValidateUIMessages,
  type UIMessage,
} from 'ai';
import { getCurrentUserId } from '@/lib/currentUserId';
import { getUserAiConfig } from '@/lib/ai/userAiConfig';
import { streamChat } from '@/lib/ai/generate';
import { resolvePromptMode } from '@/lib/ai/promptModeStore';
import { buildChatTools } from '@/lib/ai/chatTools';
import { formatPageContext } from '@/lib/ai/chatContext';
import { buildPortfolioContext } from '@/lib/ai/portfolioContext';
import { buildNotesContext } from '@/lib/mitra-chat/notesContext';
import { buildChatWebTools } from '@/lib/mitra-chat/webTools';
import { buildMemoryContext } from '@/lib/mitra-chat/memory/context';
import { buildMemoryTools } from '@/lib/mitra-chat/memory/tools';
import { getPreferences } from '@/lib/preferences/store';
import { appendTurn, clearHistory, recentUserQuestions } from '@/lib/chat/chatHistory';
import { syncRecentChat } from '@/lib/rag/userSync';
import { logEvent } from '@/lib/system/eventLog';
import { prepareAdvisorChat } from '@/lib/advisor/behaviour/chat';
import { composeMitraPrompt } from '@/lib/mitra-harness/composePrompt';
import { buildExperienceContext } from '@/lib/mitra-harness/experience/context';
import { reflectContrastiveTurn } from '@/lib/mitra-harness/experience/reflector';
import { liveExperienceStore } from '@/lib/mitra-harness/experience/store';
import { buildTurnLedgerEntry, recordTurnLedger } from '@/lib/mitra-harness/ledger';
import { liveTurnLedgerStore } from '@/lib/mitra-harness/ledgerStore';
import { resolveToolSurface } from '@/lib/mitra-harness/toolSurface';
import { verifyMitraTurn } from '@/lib/mitra-harness/verify';
import type { PageContextValue } from '@/lib/dashboard/pageContextTypes';

export const dynamic = 'force-dynamic';
// A tool-calling turn can take several round-trips (retrieval embed +
// fundamentals-api calls); give it more room than a plain completion.
export const maxDuration = 120;
// Room for a screening conversation: a few tuning `run_screener` calls, the
// final `open_screener`, then the written answer (ADR 0034).
const MAX_TOOL_STEPS = 9;

const MAX_TURNS = 12;

// ADR 0022: the request body carries AI SDK `UIMessage[]` (from `useChat`)
// plus an optional `pageContext` describing where the user currently is.
// Message *shape* is validated separately via `safeValidateUIMessages` —
// this schema only bounds the array length and the page-context payload.
const pageContextSchema: z.ZodType<PageContextValue> = z.object({
  page: z.enum(['dashboard', 'portfolio', 'markets', 'stock']),
  ticker: z.string().trim().min(1).max(20).optional(),
  range: z.string().trim().min(1).max(10).optional(),
});

const bodySchema = z.object({
  messages: z.array(z.unknown()).min(1).max(MAX_TURNS),
  pageContext: pageContextSchema.nullable().optional(),
});

/** Joins a UI message's text parts — used to persist the plain-text turn
 * (chat history / retrieval corpus) regardless of the richer part shape. */
function textFromParts(message: UIMessage): string {
  return message.parts
    .filter((p): p is Extract<UIMessage['parts'][number], { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim();
}

function lastUserText(messages: UIMessage[]): string {
  const last = [...messages].reverse().find((m) => m.role === 'user');
  return last ? textFromParts(last) : '';
}

/** A fixed assistant reply, streamed in the same shape as a model reply. */
function textReply(text: string): Response {
  const stream = createUIMessageStream({
    execute: ({ writer }) => {
      writer.write({ type: 'text-start', id: 'advisor-reply' });
      writer.write({ type: 'text-delta', id: 'advisor-reply', delta: text });
      writer.write({ type: 'text-end', id: 'advisor-reply' });
    },
  });
  return createUIMessageStreamResponse({ stream });
}

async function handlePOST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 422 });

  const validated = await safeValidateUIMessages({ messages: parsed.data.messages });
  if (!validated.success) return NextResponse.json({ error: 'Invalid request' }, { status: 422 });
  const uiMessages = validated.data;

  // Mitra is a per-user surface — the caller's own key (or, in self-host,
  // the deployment env key). Never the hosted operator's key (ADR 0018 §2).
  const aiConfig = await getUserAiConfig(userId);
  if (!aiConfig) {
    return NextResponse.json(
      { error: 'no_ai_key', hint: 'Add your AI provider key in Settings.' },
      { status: 400 }
    );
  }

  const context = await buildPortfolioContext(userId);
  const pageContextLine = formatPageContext(parsed.data.pageContext ?? null);
  const lastUserMessage = lastUserText(uiMessages);

  // Mitra Advisor (ADR 0035, 0070): null unless the flag is on and a
  // policy exists, in which case chat is exactly what it was before.
  const advisor = await prepareAdvisorChat(userId, lastUserMessage, new Date(), aiConfig).catch(() => null);
  if (advisor?.blockedReply) return textReply(advisor.blockedReply);

  // Guarded unless a local user or a hosted admin opted in (ADR 0054, 0070).
  const promptMode = await resolvePromptMode(userId);
  const advisorToolsOnly = Boolean(advisor?.advisorToolsOnly);
  // The user's notes are read on every question, not only when the model decides to search (#400); the page's stock counts as named.
  const recentUserText = [...uiMessages.filter((m) => m.role === 'user').slice(-3).map(textFromParts), parsed.data.pageContext?.ticker ?? ''].join('\n');
  const notesContext = await buildNotesContext({ userId, query: lastUserMessage, recentText: recentUserText });
  // Web search (#401), unless the user switched it off or the advisor-only mode (a fixed tool set) is on.
  const chatPrefs = (await getPreferences(userId).catch(() => null))?.chat;
  const canSearchWeb = chatPrefs?.webSearch !== false && !advisorToolsOnly;
  // Memory (#402): the chat drawer has no attachments, so Mitra can both use and save memories unless the user switched it off.
  const memoryOn = chatPrefs?.memory !== false && !advisorToolsOnly;
  const adaptiveLearningOn = chatPrefs?.adaptiveLearning === true && !advisorToolsOnly;
  const [memoryContext, experienceContext] = await Promise.all([
    memoryOn ? buildMemoryContext(userId) : Promise.resolve(''),
    adaptiveLearningOn ? buildExperienceContext(userId, lastUserMessage) : Promise.resolve(''),
  ]);
  const userTexts = uiMessages.filter((m) => m.role === 'user').slice(-5).map(textFromParts);

  const toolSurface = resolveToolSurface({
    surface: 'drawer',
    hasAttachments: false,
    advisorToolsOnly,
    platformAccess: false,
    canSearchWeb,
    canWriteMemory: memoryOn,
    canShowCards: false,
    baseTools: buildChatTools(userId),
    webTools: canSearchWeb ? buildChatWebTools({ userText: lastUserMessage }) : undefined,
    memoryTools: memoryOn ? buildMemoryTools({ userId, userTexts }) : undefined,
    advisorTools: advisor?.tools,
  });

  const composed = composeMitraPrompt({
    surface: 'drawer',
    promptMode,
    userText: lastUserMessage,
    recentUserText,
    hasAttachments: false,
    hasNotes: notesContext.length > 0,
    canSearchWeb,
    platformAccess: false,
    canShowCards: false,
    memoryOn,
    canWriteMemory: memoryOn,
    advisorToolsOnly,
    portfolioContext: context,
    notesContext,
    memoryContext,
    experienceContext,
    pageContextLine,
    advisorAddendum: advisor?.systemAddendum,
    withheldReasons: toolSurface.withheldReasons,
  });

  const modelMessages = await convertToModelMessages(uiMessages);
  const turnStartedAt = Date.now();

  try {
    const result = streamChat(aiConfig, composed.system, modelMessages, {
      tools: toolSurface.tools,
      maxSteps: MAX_TOOL_STEPS,
      onFinish: async ({ text, stepsCount, finishReason, toolCalls }) => {
        const outcomes = [...(toolCalls ?? [])];
        const verification = verifyMitraTurn({
          promptMode: composed.promptMode,
          rawText: text,
          toolCalls: outcomes,
          stepsCount: stepsCount ?? 1,
          maxSteps: MAX_TOOL_STEPS,
          askUserCalled: false,
          holdingProposalCalled: false,
          aborted: false,
        });
        if (!verification.passed) {
          const failedChecks = verification.issues.filter((i) => i.severity === 'fail').map((i) => i.check).join(', ');
          void logEvent({ level: 'warn', source: 'mitra:verify', message: `Drawer post-turn check flagged (${failedChecks})` });
        }
        void recordTurnLedger(
          buildTurnLedgerEntry({
            userId,
            surface: 'drawer',
            conversationId: null,
            messageId: null,
            provider: aiConfig.provider,
            model: aiConfig.model?.trim() || 'default',
            promptMode: composed.promptMode,
            hasAttachments: false,
            matchedPlaybooks: composed.matchedPlaybooks,
            enabledToolGroups: toolSurface.enabledGroups,
            stepsCount: stepsCount ?? 1,
            maxSteps: MAX_TOOL_STEPS,
            toolCalls: outcomes,
            retried: false,
            aborted: false,
            finishReason: finishReason ?? null,
            latencyMs: Date.now() - turnStartedAt,
            verification,
          }),
          liveTurnLedgerStore
        );
        if (!text.trim() || !lastUserMessage) return;
        await appendTurn(userId, lastUserMessage, text);
        void syncRecentChat(userId, await recentUserQuestions(userId));

        const stepsUsed = stepsCount ?? 1;
        const toolErrorCount = outcomes.reduce((sum, t) => sum + t.failed, 0);
        if (adaptiveLearningOn && finishReason !== 'error' && (toolErrorCount > 0 || stepsUsed >= MAX_TOOL_STEPS)) {
          await reflectContrastiveTurn(
            {
              userId,
              aiConfig,
              adaptiveLearningEnabled: adaptiveLearningOn,
              advisorToolsOnly,
              hasAttachments: false,
              evidence: 'tool_failure',
              userQuestion: lastUserMessage,
              toolCalls: outcomes,
              stepsCount: stepsUsed,
              maxSteps: MAX_TOOL_STEPS,
              verification,
              matchedPlaybooks: composed.matchedPlaybooks,
            },
            { store: liveExperienceStore }
          );
        }
      },
    });
    return result.toUIMessageStreamResponse({
      // Without this the client only ever sees "An error occurred." and the
      // cause (bad key, provider rejecting a tool schema, quota) is lost.
      // Log it for the operator; show the user something actionable.
      onError: (error) => {
        const detail = error instanceof Error ? error.message : String(error);
        void logEvent({ level: 'error', source: 'api:ai/chat', message: `Chat stream failed: ${detail.slice(0, 400)}` });
        return 'The AI provider returned an error. Check your key and model in Settings, then try again.';
      },
    });
  } catch {
    return NextResponse.json({ error: 'The AI request failed. Please try again.' }, { status: 502 });
  }
}

async function handleDELETE() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const removed = await clearHistory(userId);
  void syncRecentChat(userId, []);
  return NextResponse.json({ success: true, data: { removed } });
}

export const POST = withRateLimit(handlePOST, 'ai');
export const DELETE = handleDELETE;
