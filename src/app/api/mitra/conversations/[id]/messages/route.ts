import { after, NextResponse } from 'next/server';
import { mustAskWhichHolding } from '@/lib/mitra-chat/mustAsk';
import { listHoldings } from '@/lib/holdings';
import { convertToModelMessages, createUIMessageStream, createUIMessageStreamResponse, generateId, type UIMessage } from 'ai';
import { getCurrentUserId } from '@/lib/currentUserId';
import { resolveInternalOrigin } from '@/lib/security/internalOrigin';
import { withRateLimit } from '@/lib/rateLimit';
import {
  candidateToAiConfig,
  classifyTaskIntent,
  createFailoverUIMessageStream,
  resolveModelCandidates,
  type RoutedCandidate,
} from '@/lib/ai/modelRouter';
import { streamChat } from '@/lib/ai/generate';
import { selectPromptMode } from '@/lib/ai/promptMode';
import { canUsePrivilegedModes } from '@/lib/auth/privilegedModes';
import { buildA2uiTools } from '@/lib/ai/a2uiTools';
import { buildAskUserTools, buildChatTools } from '@/lib/ai/chatTools';
import { getEnrichedHoldings } from '@/lib/dashboard/enrichedHoldings';
import { PLATFORM_CATALOG_TEXT, buildPlatformApiTools } from '@/lib/ai/platformApiTools';
import { getPreferences } from '@/lib/preferences/store';
import { buildPortfolioContext } from '@/lib/ai/portfolioContext';
import { prepareAdvisorChat } from '@/lib/advisor/behaviour/chat';
import { logEvent } from '@/lib/system/eventLog';
import { checkReplyForAdvice, refineTaskIntent } from '@/lib/ai/decision/use';
import { extractCopyableResponse } from '@/lib/mitra-chat/responseText';
import { supportsKind, unsupportedReason } from '@/lib/mitra-chat/attachments';
import { ASK_USER_TOOL } from '@/lib/mitra-chat/askUser';
import { stopWhenCardShown } from '@/lib/mitra-chat/holdingProposal';
import { buildHoldingProposalTools } from '@/lib/ai/holdingProposalTool';
import { appendMessages, getConversation, loadMessages, planReplacement, replaceMessages, saveSummary } from '@/lib/mitra-chat/conversations';
import { reportSaveFailure } from '@/lib/mitra-chat/saveTurn';
import { getFileStore } from '@/lib/mitra-chat/gridFsFileStore';
import { isRetryOfLast, parseMessageTurnAction, sanitizeUserMessage } from '@/lib/mitra-chat/messageInput';
import { prepareModelMessages } from '@/lib/mitra-chat/prepareMessages';
import { summariseSlice } from '@/lib/mitra-chat/summarize';
import { buildNotesContext } from '@/lib/mitra-chat/notesContext';
import { buildChatWebTools } from '@/lib/mitra-chat/webTools';
import { buildMemoryContext } from '@/lib/mitra-chat/memory/context';
import { buildMemoryTools } from '@/lib/mitra-chat/memory/tools';
import { listNoteSummaries } from '@/lib/mitra-chat/notesList';
import { listNotes } from '@/lib/notes/userNotes';
import { shouldSaveReply } from '@/lib/mitra-chat/replyPolicy';
import { gapFallbackStart, planWindow } from '@/lib/mitra-chat/window';
import { composeMitraPrompt } from '@/lib/mitra-harness/composePrompt';
import { buildExperienceContext } from '@/lib/mitra-harness/experience/context';
import { reflectContrastiveTurn } from '@/lib/mitra-harness/experience/reflector';
import { liveExperienceStore } from '@/lib/mitra-harness/experience/store';
import { buildTurnLedgerEntry, extractToolOutcomes, recordTurnLedger } from '@/lib/mitra-harness/ledger';
import { liveTurnLedgerStore } from '@/lib/mitra-harness/ledgerStore';
import { liveFeedbackStore } from '@/lib/mitra-harness/feedbackStore';
import {
  REDO_TEMPERATURE,
  buildRedoPromptContext,
  buildSessionDislikeHint,
  formatRedoReflectionSummary,
} from '@/lib/mitra-harness/redo';
import { resolveToolSurface } from '@/lib/mitra-harness/toolSurface';
import { verifyFromParts } from '@/lib/mitra-harness/verify';
import {
  buildSkillIndexPrompt,
  extractLeadingSlashCommand,
  formatActivatedSkillPrompt,
} from '@/lib/mitra-skills/skillFormat';
import { stopWhenSkillProposed } from '@/lib/mitra-skills/skillProposal';
import { listMergedSkills } from '@/lib/mitra-skills/skillStore';
import { buildSkillTools } from '@/lib/mitra-skills/skillTools';
import { MAX_TOOL_STEPS } from '@/lib/mitra-chat/limits';

function scheduleBackground(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    // Outside a Next.js request scope (or after headers detach), fall back to fire-and-forget.
    void task();
  }
}

export const dynamic = 'force-dynamic';
// A tool-calling turn plus an occasional summarisation can take several round-trips.
export const maxDuration = 300;

const MAX_OUTPUT_TOKENS = 4096;

type Ctx = { params: Promise<{ id: string }> };

const err = (error: string, status: number, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ success: false, data: null, error, ...extra }, { status });

/** A fixed assistant reply, streamed in the same shape as a model reply. */
function textReply(text: string): Response {
  const stream = createUIMessageStream({
    execute: ({ writer }) => {
      writer.write({ type: 'text-start', id: 'fixed-reply' });
      writer.write({ type: 'text-delta', id: 'fixed-reply', delta: text });
      writer.write({ type: 'text-end', id: 'fixed-reply' });
    },
  });
  return createUIMessageStreamResponse({ stream });
}

const textOf = (m: UIMessage): string =>
  m.parts
    .filter((p): p is Extract<UIMessage['parts'][number], { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim();

async function handleMessage(request: Request, ctx?: unknown) {
  const userId = await getCurrentUserId();
  if (!userId) return err('Not authenticated', 401);
  const { id } = await (ctx as Ctx).params;

  const body = (await request.json().catch(() => null)) as {
    message?: unknown;
    modelSelection?: unknown;
    activeSlashCommand?: unknown;
    mode?: unknown;
    targetMessageId?: unknown;
  } | null;
  if (!body) return err('Invalid request', 422);

  const action = parseMessageTurnAction({ mode: body.mode, targetMessageId: body.targetMessageId });
  if (!action.ok) return err(action.error, 422);

  const modelSelection = typeof body.modelSelection === 'string' ? body.modelSelection.trim() : 'auto';
  const activeSlashCommand = typeof body.activeSlashCommand === 'string' ? body.activeSlashCommand.trim() : undefined;

  const conversation = await getConversation(userId, id);
  if (!conversation) return err('Conversation not found', 404);

  const store = getFileStore();
  const incoming = await sanitizeUserMessage(body.message, { userId, conversationId: id, store });
  if (!incoming.ok) return err(incoming.error, incoming.status);

  const userText = textOf(incoming.message);
  const slashTrigger = extractLeadingSlashCommand(userText);
  const resolvedSlashCommand = slashTrigger?.command ?? activeSlashCommand;
  const prefs = await getPreferences(userId);
  // The rule-based intent, sharpened by a Gemini Decision model when the user opted in (#561, ADR 0104); the same intent otherwise.
  const intent = await refineTaskIntent({
    userId,
    enabled: prefs.chat.decisionChecks,
    prompt: userText,
    heuristic: classifyTaskIntent(userText, resolvedSlashCommand),
    slashCommand: resolvedSlashCommand,
  });
  const requiresFiles = incoming.kinds.some((k) => k !== 'text');

  // The caller's own keys (or self-host env key) — never the hosted operator's (ADR 0018 §2).
  const candidates = await resolveModelCandidates(userId, {
    selection: modelSelection,
    intent,
    requiresFiles,
  });
  if (candidates.length === 0) {
    if (requiresFiles) {
      const anyCandidates = await resolveModelCandidates(userId, {
        selection: modelSelection,
        intent,
        requiresFiles: false,
      });
      if (anyCandidates.length > 0) {
        const reason = unsupportedReason(candidateToAiConfig(anyCandidates[0]), incoming.kinds);
        if (reason) return err('attachment_unsupported', 422, { hint: reason });
      }
    }
    return err('no_ai_key', 400, { hint: 'Add your AI provider key in Settings.' });
  }
  const primaryConfig = candidateToAiConfig(candidates[0], userId);

  const history = await loadMessages(userId, id);
  let all: UIMessage[];
  let retry = false;
  let isRedo = false;
  let summarizedThrough = conversation.summarizedThrough;
  let rejectedAssistantText = '';
  let rejectedToolNames: string[] = [];
  let rejectedReflectionSummary: string | null = null;
  // Redo and Edit keep the old turn stored until the new reply is ready to take its place (#753).
  let replacedIds: string[] | null = null;
  let rejectedMessageId: string | null = null;

  if (action.mode === 'edit') {
    const editTargetId = action.targetMessageId ?? incoming.message.id;
    if (editTargetId !== incoming.message.id) {
      return err('Edited message id does not match target message.', 422);
    }
    const plan = await planReplacement(userId, id, editTargetId, 'user');
    if (!plan) {
      return err('Only the last user message can be edited.', 409);
    }
    replacedIds = plan.replacedIds;
    await store.markAttached(userId, incoming.fileIds);
    all = [...plan.remaining, incoming.message];
    summarizedThrough = Math.min(summarizedThrough, plan.remaining.length);
  } else if (action.mode === 'redo') {
    const lastMsg = history.at(-1);
    const prevUser = history.at(-2);
    if (
      history.length < 2 ||
      lastMsg?.role !== 'assistant' ||
      (action.targetMessageId && lastMsg.id !== action.targetMessageId) ||
      prevUser?.role !== 'user' ||
      prevUser.id !== incoming.message.id
    ) {
      return err('Only the latest assistant response can be regenerated.', 409);
    }
    rejectedAssistantText = textOf(lastMsg);
    const priorToolOutcomes = extractToolOutcomes(lastMsg.parts);
    rejectedToolNames = priorToolOutcomes.map((t) => t.name);
    const priorVerification = verifyFromParts(lastMsg.parts, {
      promptMode: 'guarded',
      toolCalls: priorToolOutcomes,
      stepsCount: Math.max(1, priorToolOutcomes.length),
      maxSteps: MAX_TOOL_STEPS,
      aborted: false,
    });
    rejectedReflectionSummary = formatRedoReflectionSummary({
      previousReplyText: rejectedAssistantText,
      toolCalls: priorToolOutcomes,
      verificationIssues: priorVerification.issues.map((i) => i.detail),
    });

    const plan = await planReplacement(userId, id, lastMsg.id, 'assistant');
    if (!plan) {
      return err('Only the latest assistant response can be regenerated.', 409);
    }
    replacedIds = plan.replacedIds;
    rejectedMessageId = lastMsg.id;
    all = plan.remaining;
    summarizedThrough = Math.min(summarizedThrough, plan.remaining.length);
    isRedo = true;
  } else {
    // A client retry (after a provider error) resends the already-stored last user turn.
    retry = isRetryOfLast(history, incoming.message);
    if (!retry && !(await appendMessages(userId, id, [incoming.message]))) {
      return err('This conversation is full. Start a new chat.', 409);
    }
    await store.markAttached(userId, incoming.fileIds);
    all = retry ? [...history] : [...history, incoming.message];
  }

  const saveReply = async (reply: UIMessage): Promise<boolean> => {
    if (!replacedIds) return appendMessages(userId, id, [reply]);
    const turn = action.mode === 'edit' ? [incoming.message, reply] : [reply];
    if (!(await replaceMessages(userId, id, replacedIds, turn))) return false;
    // A Redo that succeeded is a sign of dissatisfaction; explicit feedback is never overwritten.
    if (rejectedMessageId) {
      scheduleBackground(async () => {
        await liveFeedbackStore
          .upsertIfMissing?.(userId, id, { messageId: rejectedMessageId, rating: 'down', tags: [], note: 'Regenerated via Redo' })
          .catch(() => false);
      });
    }
    return true;
  };

  const advisor = await prepareAdvisorChat(userId, userText, new Date(), primaryConfig).catch(() => null);
  if (advisor?.blockedReply) {
    const saved = await saveReply({ id: generateId(), role: 'assistant', parts: [{ type: 'text', text: advisor.blockedReply }] });
    return saved ? textReply(advisor.blockedReply) : err('Mitra could not save that reply. Please try again.', 500);
  }

  // Context window: newest messages verbatim, older ones folded into a stored summary.
  // If summarising fails, keep the gap verbatim rather than silently forgetting it.
  const plan = planWindow(all, summarizedThrough);
  let summary = conversation.summary;
  let keepFrom = plan.keepFrom;
  const { from, to } = plan.unsummarized;
  if (to > from) {
    const folded = await summariseSlice(primaryConfig, summary, all.slice(from, to));
    if (folded === null) {
      keepFrom = gapFallbackStart(all, from, plan.keepFrom);
    } else {
      summary = folded;
      await saveSummary(userId, id, folded, to);
    }
  }

  // On a retry the previous attempt failed — possibly because the provider could not read an
  // attachment — so resend text only rather than looping on the same bytes.
  const prepared = await prepareModelMessages(all.slice(keepFrom), {
    store,
    userId,
    canRead: (kind) => (retry ? kind === 'text' : supportsKind(primaryConfig, kind)),
  });
  const hasAttachments = all.slice(keepFrom).some((m) => m.parts.some((p) => p.type === 'file'));

  const advisorToolsOnly = Boolean(advisor?.advisorToolsOnly);
  // Web search (#401): off when the user switched it off, in advisor-only mode (fixed tool set), and while a file is attached (a file's text must
  // not be able to steer the model into searching or opening addresses).
  const canSearchWeb = prefs.chat.webSearch && !hasAttachments && !advisorToolsOnly;
  // Memory (#402): used unless switched off or in advisor-only mode; Mitra can only save or delete while no file is attached, and a memory must be
  // supported by words the user typed (their own text messages, never a file's content).
  const memoryOn = prefs.chat.memory && !advisorToolsOnly;
  const canWriteMemory = memoryOn && !hasAttachments;
  const adaptiveLearningOn = prefs.chat.adaptiveLearning && !advisorToolsOnly;
  const userTexts = all.filter((m) => m.role === 'user').slice(-5).map(textOf);
  // The user's notes are read on every question, not only when the model decides to search (#400). The user's own recent messages are
  // searched for stock tickers, so a note about a stock they just named is surfaced.
  const recentUserText = all.filter((m) => m.role === 'user').slice(-3).map(textOf).join('\n');
  const [memoryContext, context, notesContext, experienceContext, mergedSkills, feedbackList] = await Promise.all([
    memoryOn ? buildMemoryContext(userId) : Promise.resolve(''),
    buildPortfolioContext(userId).catch(() => ''),
    buildNotesContext({ userId, query: userText, recentText: recentUserText }),
    adaptiveLearningOn ? buildExperienceContext(userId, userText) : Promise.resolve(''),
    !advisorToolsOnly ? listMergedSkills(userId).catch(() => []) : Promise.resolve([]),
    liveFeedbackStore.listByConversation(userId, id).catch(() => []),
  ]);
  const dislikeCount = feedbackList.filter((f) => f.rating === 'down').length;
  const redoContext = isRedo
    ? buildRedoPromptContext({ previousReplyText: rejectedAssistantText, previousToolNames: rejectedToolNames })
    : '';
  const sessionFeedbackHint = !isRedo ? buildSessionDislikeHint(dislikeCount) : '';
  const skillIndexContext = !advisorToolsOnly ? buildSkillIndexPrompt(mergedSkills) : '';
  const activatedSkill =
    !advisorToolsOnly && resolvedSlashCommand
      ? mergedSkills.find((s) => s.enabled && s.slashCommand?.toLowerCase() === resolvedSlashCommand.toLowerCase()) ?? null
      : null;
  const activeSkillContext = activatedSkill ? formatActivatedSkillPrompt(activatedSkill) : '';
  const canAsk = !advisorToolsOnly;
  const canShowCards = prefs.chat.richReplies && !advisorToolsOnly;

  const toolSurface = resolveToolSurface({
    surface: 'workspace',
    hasAttachments,
    advisorToolsOnly,
    platformAccess: prefs.chat.platformAccess,
    canSearchWeb,
    canWriteMemory,
    canShowCards,
    baseTools: buildChatTools(userId),
    platformTools: prefs.chat.platformAccess
      ? buildPlatformApiTools({ origin: resolveInternalOrigin(process.env, request.url), cookie: request.headers.get('cookie') })
      : undefined,
    askUserTools: canAsk ? buildAskUserTools() : undefined,
    holdingProposalTools: canAsk && !hasAttachments ? buildHoldingProposalTools(userId) : undefined,
    skillTools: !advisorToolsOnly ? buildSkillTools({ userId, allowWriteProposals: !hasAttachments }) : undefined,
    webTools: canSearchWeb ? buildChatWebTools({ userText, userId }) : undefined,
    memoryTools: canWriteMemory ? buildMemoryTools({ userId, userTexts }) : undefined,
    a2uiTools: canShowCards
      ? buildA2uiTools(() => getEnrichedHoldings(userId), async (filter) => listNoteSummaries(await listNotes(userId), filter))
      : undefined,
    advisorTools: advisor?.tools,
  });

  // Guarded unless a local user or a hosted admin opted in (ADR 0054, 0070).
  const promptMode = selectPromptMode({ hosted: !canUsePrivilegedModes(userId), unrestricted: prefs.chat.unrestricted });
  const composed = composeMitraPrompt({
    surface: 'workspace',
    promptMode,
    userText,
    recentUserText,
    hasAttachments,
    hasNotes: notesContext.length > 0,
    canSearchWeb,
    platformAccess: prefs.chat.platformAccess,
    canShowCards,
    memoryOn,
    canWriteMemory,
    advisorToolsOnly,
    platformCatalogText: PLATFORM_CATALOG_TEXT,
    replyLanguage: prefs.chat.replyLanguage,
    portfolioContext: context,
    notesContext,
    memoryContext,
    experienceContext,
    skillIndexContext,
    activeSkillContext,
    summary,
    advisorAddendum: advisor?.systemAddendum,
    withheldReasons: toolSurface.withheldReasons,
    sessionFeedbackHint,
    redoContext,
  });

  // "Should I add to my position?" with several holdings: the model tends to ask back in text, so the card is forced (#574).
  const forceAsk =
    canAsk &&
    !hasAttachments &&
    mustAskWhichHolding({
      text: userText,
      userTurns: all.filter((m) => m.role === 'user').length,
      holdings: (await listHoldings(userId).catch(() => [])).length,
    });
  const askTool = toolSurface.tools[ASK_USER_TOOL];
  // Only the question tool on a forced turn: provider search tools cannot be mixed with a forced function call.
  const turnTools = forceAsk && askTool ? { [ASK_USER_TOOL]: askTool } : toolSurface.tools;

  // With the tools, a card from an earlier turn reaches the model as its text summary, not as the full layout.
  const modelMessages = await convertToModelMessages(prepared, { tools: toolSurface.tools });
  const turnStartedAt = Date.now();
  let stepsCompleted = 0;
  let usedCandidate: RoutedCandidate = candidates[0];
  let saveFailed = false;

  try {
    const stream = createFailoverUIMessageStream({
      userId,
      candidates,
      originalMessages: all,
      generateId,
      onCandidateUsed: (candidate) => {
        usedCandidate = candidate;
      },
      run: (candidate) => {
        stepsCompleted = 0;
        return streamChat(candidateToAiConfig(candidate, userId), composed.system, modelMessages, {
          tools: turnTools,
          ...(forceAsk && askTool ? { forceTool: ASK_USER_TOOL } : {}),
          maxSteps: MAX_TOOL_STEPS,
          ...(canAsk ? { stopAfterTool: ASK_USER_TOOL, stopWhen: [stopWhenCardShown, stopWhenSkillProposed] } : {}),
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          ...(isRedo ? { temperature: REDO_TEMPERATURE } : {}),
          onStepEnd: () => {
            stepsCompleted += 1;
          },
          onFinish: ({ stepsCount }) => {
            if (typeof stepsCount === 'number' && stepsCount > stepsCompleted) {
              stepsCompleted = stepsCount;
            }
          },
        });
      },
      onEnd: async ({ responseMessage, isAborted, isCancelled, finishReason }) => {
        // Only a completed reply is stored: a partial one would make a client retry look like a new turn. Saved first, so
        // nothing below can stop it.
        try {
          // A Redo or Edit also needs a finish reason: a stream cut off by a provider error has none, and its partial reply
          // must not take the place of a complete one.
          const complete = !replacedIds || finishReason !== undefined;
          if (complete && shouldSaveReply({ isAborted, isCancelled: Boolean(isCancelled), finishReason, parts: responseMessage.parts })) {
            saveFailed = !(await saveReply(responseMessage));
            if (saveFailed) void logEvent({ level: 'error', source: 'api:mitra/messages', message: 'Mitra chat save refused' });
          }
        } catch (error) {
          // An exception here would cut the response off mid-stream, so log it (type and message only, never chat text).
          saveFailed = true;
          const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
          void logEvent({ level: 'error', source: 'api:mitra/messages', message: `Mitra chat save failed: ${detail.slice(0, 400)}` });
        }

        const toolCalls = extractToolOutcomes(responseMessage.parts);
        const verification = verifyFromParts(responseMessage.parts, {
          promptMode: composed.promptMode,
          toolCalls,
          stepsCount: Math.max(stepsCompleted, toolCalls.length > 0 ? 1 : 0),
          maxSteps: MAX_TOOL_STEPS,
          aborted: isAborted || Boolean(isCancelled),
        });
        if (!verification.passed) {
          const failedChecks = verification.issues.filter((i) => i.severity === 'fail').map((i) => i.check).join(', ');
          scheduleBackground(() =>
            logEvent({ level: 'warn', source: 'mitra:verify', message: `Guarded post-turn check flagged (${failedChecks})` })
          );
        }
        if (
          !isAborted &&
          !isCancelled &&
          finishReason !== 'error' &&
          shouldSaveReply({ isAborted, isCancelled: Boolean(isCancelled), finishReason, parts: responseMessage.parts }) &&
          advisor?.commitDipCooldown
        ) {
          await advisor.commitDipCooldown().catch(() => undefined);
        }
        if (!isAborted && !isCancelled) {
          scheduleBackground(async () => {
            await checkReplyForAdvice({
              userId,
              enabled: prefs.chat.decisionChecks,
              promptMode: composed.promptMode,
              reply: extractCopyableResponse(responseMessage),
            });
          });
        }
        scheduleBackground(() =>
          recordTurnLedger(
            buildTurnLedgerEntry({
              userId,
              surface: 'workspace',
              conversationId: id,
              messageId: responseMessage.id || null,
              provider: usedCandidate.provider,
              model: usedCandidate.model,
              promptMode: composed.promptMode,
              hasAttachments,
              matchedPlaybooks: composed.matchedPlaybooks,
              enabledToolGroups: toolSurface.enabledGroups,
              stepsCount: Math.max(stepsCompleted, 1),
              maxSteps: MAX_TOOL_STEPS,
              toolCalls,
              retried: retry || isRedo,
              aborted: isAborted || Boolean(isCancelled),
              finishReason: finishReason ?? null,
              latencyMs: Date.now() - turnStartedAt,
              verification,
            }),
            liveTurnLedgerStore
          )
        );

        const stepsUsed = Math.max(stepsCompleted, 1);
        const toolErrorCount = toolCalls.reduce((sum, t) => sum + t.failed, 0);
        if (adaptiveLearningOn && !isAborted && !isCancelled && finishReason !== 'error' && (retry || isRedo || toolErrorCount > 0 || stepsUsed >= MAX_TOOL_STEPS)) {
          await reflectContrastiveTurn(
            {
              userId,
              aiConfig: candidateToAiConfig(usedCandidate, userId),
              adaptiveLearningEnabled: adaptiveLearningOn,
              advisorToolsOnly,
              hasAttachments,
              evidence: retry || isRedo ? 'retry_contrast' : 'tool_failure',
              userQuestion: userText,
              toolCalls,
              stepsCount: stepsUsed,
              maxSteps: MAX_TOOL_STEPS,
              verification,
              matchedPlaybooks: composed.matchedPlaybooks,
              priorAttemptSummary: isRedo
                ? rejectedReflectionSummary
                : retry
                  ? 'The user retried the previous attempt for this same message.'
                  : null,
            },
            { store: liveExperienceStore }
          );
        }
      },
    });
    return createUIMessageStreamResponse({ stream: reportSaveFailure(stream, () => saveFailed) });
  } catch {
    return err('The AI request failed. Please try again.', 502);
  }
}

async function handlePOST(request: Request, ctx?: unknown) {
  try {
    return await handleMessage(request, ctx);
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    void logEvent({ level: 'error', source: 'api:mitra/messages', message: `Mitra chat request failed: ${detail.slice(0, 400)}` });
    // Detail is only echoed outside production; users get a generic message.
    return err('Mitra could not process that message. Please try again.', 500, process.env.NODE_ENV === 'production' ? {} : { detail });
  }
}

export const POST = withRateLimit(handlePOST, 'ai');
