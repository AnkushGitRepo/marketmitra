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
import {
  candidateToAiConfig,
  classifyTaskIntent,
  createFailoverUIMessageStream,
  resolveModelCandidates,
  type RoutedCandidate,
} from '@/lib/ai/modelRouter';
import { streamChat, type StreamChatToolOutcome } from '@/lib/ai/generate';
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
import { checkReplyForAdvice, refineTaskIntent } from '@/lib/ai/decision/use';
import { prepareAdvisorChat } from '@/lib/advisor/behaviour/chat';
import { composeMitraPrompt } from '@/lib/mitra-harness/composePrompt';
import { buildExperienceContext } from '@/lib/mitra-harness/experience/context';
import { reflectContrastiveTurn } from '@/lib/mitra-harness/experience/reflector';
import { liveExperienceStore } from '@/lib/mitra-harness/experience/store';
import { buildTurnLedgerEntry, recordTurnLedger } from '@/lib/mitra-harness/ledger';
import { liveTurnLedgerStore } from '@/lib/mitra-harness/ledgerStore';
import { MAX_TOOL_STEPS } from '@/lib/mitra-chat/limits';
import { resolveToolSurface } from '@/lib/mitra-harness/toolSurface';
import { verifyMitraTurn } from '@/lib/mitra-harness/verify';
import type { PageContextValue } from '@/lib/dashboard/pageContextTypes';

export const dynamic = 'force-dynamic';
// A tool-calling turn can take several round-trips (retrieval embed +
// fundamentals-api calls); give it more room than a plain completion.
export const maxDuration = 300;
// Room for a screening conversation (a few tuning `run_screener` calls, the
// final `open_screener`, then the written answer, ADR 0034) and for a research
// skill that searches, reads pages, verifies, then writes (#542); the cap is shared, see mitra-chat/limits.ts.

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

  const lastUserMessage = lastUserText(uiMessages);
  const chatPrefs = (await getPreferences(userId).catch(() => null))?.chat;
  // The rule-based intent, sharpened by a Gemini Decision model when the user opted in (#561, ADR 0104); the same intent otherwise.
  const intent = await refineTaskIntent({
    userId,
    enabled: chatPrefs?.decisionChecks === true,
    prompt: lastUserMessage,
    heuristic: classifyTaskIntent(lastUserMessage),
  });

  // Mitra is a per-user surface — the caller's own keys (or, in self-host,
  // the deployment env key). Never the hosted operator's key (ADR 0018 §2).
  const candidates = await resolveModelCandidates(userId, { selection: 'auto', intent }).catch((error: unknown) => {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    void logEvent({ level: 'error', source: 'api:ai/chat', message: `Model lookup failed: ${detail.slice(0, 400)}` });
    return null;
  });
  if (!candidates) {
    return NextResponse.json({ error: 'Could not read your AI settings. Please try again.' }, { status: 503 });
  }
  if (candidates.length === 0) {
    return NextResponse.json(
      { error: 'no_ai_key', hint: 'Add your AI provider key in Settings.' },
      { status: 400 }
    );
  }
  const primaryConfig = candidateToAiConfig(candidates[0], userId);

  const context = await buildPortfolioContext(userId);
  const pageContextLine = formatPageContext(parsed.data.pageContext ?? null);

  // Mitra Advisor (ADR 0035, 0070): null unless the flag is on and a
  // policy exists, in which case chat is exactly what it was before.
  const advisor = await prepareAdvisorChat(userId, lastUserMessage, new Date(), primaryConfig).catch(() => null);
  if (advisor?.blockedReply) return textReply(advisor.blockedReply);

  // Guarded unless a local user or a hosted admin opted in (ADR 0054, 0070).
  const promptMode = await resolvePromptMode(userId);
  const advisorToolsOnly = Boolean(advisor?.advisorToolsOnly);
  // The user's notes are read on every question, not only when the model decides to search (#400); the page's stock counts as named.
  const recentUserText = [...uiMessages.filter((m) => m.role === 'user').slice(-3).map(textFromParts), parsed.data.pageContext?.ticker ?? ''].join('\n');
  const notesContext = await buildNotesContext({ userId, query: lastUserMessage, recentText: recentUserText });
  // Web search (#401), unless the user switched it off or the advisor-only mode (a fixed tool set) is on.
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
    webTools: canSearchWeb ? buildChatWebTools({ userText: lastUserMessage, userId }) : undefined,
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
    replyLanguage: chatPrefs?.replyLanguage,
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
  let usedCandidate: RoutedCandidate = candidates[0];
  let finalText = '';
  let finalSteps = 1;
  let finalFinishReason: string | undefined;
  let finalToolCalls: readonly StreamChatToolOutcome[] = [];

  try {
    const stream = createFailoverUIMessageStream({
      userId,
      candidates,
      onCandidateUsed: (c) => {
        usedCandidate = c;
      },
      errorText: 'The AI provider returned an error. Check your key and model in Settings, then try again.',
      run: (candidate) => {
        finalText = '';
        finalSteps = 1;
        finalFinishReason = undefined;
        finalToolCalls = [];
        return streamChat(candidateToAiConfig(candidate, userId), composed.system, modelMessages, {
          tools: toolSurface.tools,
          maxSteps: MAX_TOOL_STEPS,
          onFinish: ({ text, stepsCount, finishReason, toolCalls }) => {
            finalText = text;
            finalSteps = stepsCount ?? 1;
            finalFinishReason = finishReason;
            finalToolCalls = [...(toolCalls ?? [])];
          },
        });
      },
      onEnd: async ({ isAborted }) => {
        const outcomes = [...finalToolCalls];
        const verification = verifyMitraTurn({
          promptMode: composed.promptMode,
          rawText: finalText,
          toolCalls: outcomes,
          stepsCount: finalSteps,
          maxSteps: MAX_TOOL_STEPS,
          askUserCalled: false,
          holdingProposalCalled: false,
          aborted: isAborted,
        });
        if (!verification.passed) {
          const failedChecks = verification.issues.filter((i) => i.severity === 'fail').map((i) => i.check).join(', ');
          void logEvent({ level: 'warn', source: 'mitra:verify', message: `Drawer post-turn check flagged (${failedChecks})` });
        }
        if (!isAborted && finalFinishReason !== 'error' && finalText.trim() && advisor?.commitDipCooldown) {
          await advisor.commitDipCooldown().catch(() => undefined);
        }
        if (!isAborted) {
          void checkReplyForAdvice({ userId, enabled: chatPrefs?.decisionChecks === true, promptMode: composed.promptMode, reply: finalText });
        }
        void recordTurnLedger(
          buildTurnLedgerEntry({
            userId,
            surface: 'drawer',
            conversationId: null,
            messageId: null,
            provider: usedCandidate.provider,
            model: usedCandidate.model,
            promptMode: composed.promptMode,
            hasAttachments: false,
            matchedPlaybooks: composed.matchedPlaybooks,
            enabledToolGroups: toolSurface.enabledGroups,
            stepsCount: finalSteps,
            maxSteps: MAX_TOOL_STEPS,
            toolCalls: outcomes,
            retried: false,
            aborted: isAborted,
            finishReason: finalFinishReason ?? null,
            latencyMs: Date.now() - turnStartedAt,
            verification,
          }),
          liveTurnLedgerStore
        );
        if (!finalText.trim() || !lastUserMessage) return;
        await appendTurn(userId, lastUserMessage, finalText);
        void syncRecentChat(userId, await recentUserQuestions(userId));

        const toolErrorCount = outcomes.reduce((sum, t) => sum + t.failed, 0);
        if (adaptiveLearningOn && !isAborted && finalFinishReason !== 'error' && (toolErrorCount > 0 || finalSteps >= MAX_TOOL_STEPS)) {
          await reflectContrastiveTurn(
            {
              userId,
              aiConfig: candidateToAiConfig(usedCandidate, userId),
              adaptiveLearningEnabled: adaptiveLearningOn,
              advisorToolsOnly,
              hasAttachments: false,
              evidence: 'tool_failure',
              userQuestion: lastUserMessage,
              toolCalls: outcomes,
              stepsCount: finalSteps,
              maxSteps: MAX_TOOL_STEPS,
              verification,
              matchedPlaybooks: composed.matchedPlaybooks,
            },
            { store: liveExperienceStore }
          );
        }
      },
    });
    return createUIMessageStreamResponse({ stream });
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
