import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UIMessage } from 'ai';

const h = vi.hoisted(() => ({
  getCurrentUserId: vi.fn<() => Promise<string | null>>(),
  getConversation: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  loadMessages: vi.fn<(...args: unknown[]) => Promise<UIMessage[]>>(),
  appendMessages: vi.fn<(...args: unknown[]) => Promise<boolean>>(),
  truncateFromMessage: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  saveSummary: vi.fn<(...args: unknown[]) => Promise<void>>(),
  resolveModelCandidates: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(),
  streamChat: vi.fn(),
  getPreferences: vi.fn(),
  reflectContrastiveTurn: vi.fn(),
  recordTurnLedger: vi.fn(),
  feedbackStore: {
    upsert: vi.fn(),
    upsertIfMissing: vi.fn(),
    listByConversation: vi.fn(),
    deleteByConversation: vi.fn(),
  },
  fileStore: {
    getMeta: vi.fn(),
    markAttached: vi.fn(),
  },
}));

vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => ({}) }) }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: h.getCurrentUserId }));
vi.mock('@/lib/rateLimit', () => ({ withRateLimit: (fn: unknown) => fn }));
vi.mock('@/lib/mitra-chat/conversations', () => ({
  getConversation: h.getConversation,
  loadMessages: h.loadMessages,
  appendMessages: h.appendMessages,
  truncateFromMessage: h.truncateFromMessage,
  saveSummary: h.saveSummary,
}));
vi.mock('@/lib/mitra-chat/gridFsFileStore', () => ({ getFileStore: () => h.fileStore }));
vi.mock('@/lib/ai/modelRouter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/modelRouter')>();
  return {
    ...actual,
    resolveModelCandidates: h.resolveModelCandidates,
    createFailoverUIMessageStream: (opts: {
      candidates: unknown[];
      run: (c: unknown) => unknown;
      onEnd?: (ev: { responseMessage: UIMessage; isAborted: boolean; finishReason: string }) => Promise<void>;
    }) => {
      opts.run(opts.candidates[0]);
      void opts.onEnd?.({
        responseMessage: { id: 'a-new', role: 'assistant', parts: [{ type: 'text', text: 'Fresh reply' }] },
        isAborted: false,
        finishReason: 'stop',
      });
      return new ReadableStream({
        start(controller) {
          controller.close();
        },
      });
    },
  };
});
vi.mock('@/lib/ai/generate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/generate')>();
  return { ...actual, streamChat: h.streamChat };
});
vi.mock('@/lib/preferences/store', () => ({ getPreferences: h.getPreferences }));
vi.mock('@/lib/auth/privilegedModes', () => ({ canUsePrivilegedModes: () => false }));
vi.mock('@/lib/ai/portfolioContext', () => ({ buildPortfolioContext: async () => '' }));
vi.mock('@/lib/advisor/behaviour/chat', () => ({ prepareAdvisorChat: async () => null }));
vi.mock('@/lib/mitra-chat/notesContext', () => ({ buildNotesContext: async () => '' }));
vi.mock('@/lib/mitra-chat/memory/context', () => ({ buildMemoryContext: async () => '' }));
vi.mock('@/lib/mitra-harness/experience/context', () => ({ buildExperienceContext: async () => '' }));
vi.mock('@/lib/mitra-skills/skillStore', () => ({ listMergedSkills: async () => [] }));
vi.mock('@/lib/mitra-harness/experience/reflector', () => ({ reflectContrastiveTurn: h.reflectContrastiveTurn }));
vi.mock('@/lib/mitra-harness/experience/store', () => ({ liveExperienceStore: {} }));
vi.mock('@/lib/mitra-harness/ledger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/mitra-harness/ledger')>();
  return { ...actual, recordTurnLedger: h.recordTurnLedger };
});
vi.mock('@/lib/mitra-harness/ledgerStore', () => ({ liveTurnLedgerStore: {} }));
vi.mock('@/lib/mitra-harness/feedbackStore', () => ({ liveFeedbackStore: h.feedbackStore }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: async () => undefined }));

import { POST } from './route';

const req = (body: unknown) =>
  new Request('http://localhost/api/mitra/conversations/c1/messages', {
    method: 'POST',
    body: JSON.stringify(body),
  });
const ctx = () => ({ params: Promise.resolve({ id: 'c1' }) });

const baseHistory: UIMessage[] = [
  { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Original question' }] },
  { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'Original generic answer' }] },
];

beforeEach(() => {
  vi.clearAllMocks();
  h.getCurrentUserId.mockResolvedValue('user-1');
  h.getConversation.mockResolvedValue({
    id: 'c1',
    title: 'Chat',
    titleSource: 'auto',
    messageCount: 2,
    summary: '',
    summarizedThrough: 0,
  });
  h.loadMessages.mockResolvedValue(baseHistory);
  h.appendMessages.mockResolvedValue(true);
  h.resolveModelCandidates.mockResolvedValue([
    {
      keyId: 'k1',
      provider: 'gemini',
      apiKey: 'secret',
      model: 'gemini-2.5-flash',
      modelLabel: 'Gemini 2.5 Flash',
      intent: 'general',
      isAuto: true,
      keyLabel: 'Default',
    },
  ]);
  h.getPreferences.mockResolvedValue({
    chat: {
      platformAccess: false,
      sendOnEnter: true,
      showToolActivity: true,
      dictationLanguage: 'auto',
      replyLanguage: 'auto',
      decisionChecks: false,
      speechProvider: 'auto',
      speechVoice: '',
      memory: false,
      webSearch: false,
      richReplies: false,
      unrestricted: false,
      adaptiveLearning: false,
    },
  });
  h.feedbackStore.listByConversation.mockResolvedValue([]);
  h.feedbackStore.upsertIfMissing.mockResolvedValue(true);
  h.reflectContrastiveTurn.mockResolvedValue({ saved: false });
  h.recordTurnLedger.mockResolvedValue(undefined);
  h.streamChat.mockReturnValue({});
});

describe('POST /api/mitra/conversations/[id]/messages (edit & redo)', () => {
  it('supports editing the last user message and truncates subsequent turns', async () => {
    h.truncateFromMessage.mockResolvedValue({ remaining: [], truncated: baseHistory });
    const res = await POST(
      req({
        mode: 'edit',
        targetMessageId: 'u1',
        message: { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Edited question' }] },
      }),
      ctx()
    );
    expect(res.status).toBe(200);
    expect(h.truncateFromMessage).toHaveBeenCalledWith('user-1', 'c1', 'u1', {
      expectedRole: 'user',
      mustBeLastOfRole: true,
    });
    expect(h.appendMessages).toHaveBeenCalledWith('user-1', 'c1', [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Edited question' }] },
    ]);
  });

  it('rejects editing when truncateFromMessage refuses non-last user message', async () => {
    h.truncateFromMessage.mockResolvedValue(null);
    const res = await POST(
      req({
        mode: 'edit',
        targetMessageId: 'u-old',
        message: { id: 'u-old', role: 'user', parts: [{ type: 'text', text: 'Old' }] },
      }),
      ctx()
    );
    expect(res.status).toBe(409);
  });

  it('supports redo: rejects repetition via redoContext, bumps temperature, records negative feedback, and feeds reflection', async () => {
    h.truncateFromMessage.mockResolvedValue({
      remaining: [baseHistory[0]],
      truncated: [baseHistory[1]],
    });
    h.getPreferences.mockResolvedValue({
      chat: {
        platformAccess: false,
        sendOnEnter: true,
        showToolActivity: true,
        dictationLanguage: 'auto',
        replyLanguage: 'auto',
        decisionChecks: false,
        speechProvider: 'auto',
        speechVoice: '',
        memory: false,
        webSearch: false,
        richReplies: false,
        unrestricted: false,
        adaptiveLearning: true,
      },
    });

    const res = await POST(
      req({
        mode: 'redo',
        targetMessageId: 'a1',
        message: baseHistory[0],
      }),
      ctx()
    );
    expect(res.status).toBe(200);
    expect(h.truncateFromMessage).toHaveBeenCalledWith('user-1', 'c1', 'a1', {
      expectedRole: 'assistant',
      mustBeLastOfRole: true,
    });
    expect(h.feedbackStore.upsertIfMissing).toHaveBeenCalledWith('user-1', 'c1', {
      messageId: 'a1',
      rating: 'down',
      tags: [],
      note: 'Regenerated via Redo',
    });

    const [, systemPrompt, , streamOpts] = h.streamChat.mock.calls[0] as [unknown, string, unknown, { temperature?: number }];
    expect(systemPrompt).toContain('REDO INSTRUCTION (USER DISLIKED PREVIOUS REPLY)');
    expect(systemPrompt).toContain('Original generic answer');
    expect(streamOpts.temperature).toBe(0.7);

    await new Promise((r) => setTimeout(r, 10));
    expect(h.recordTurnLedger).toHaveBeenCalledWith(expect.objectContaining({ retried: true }), expect.anything());
    expect(h.reflectContrastiveTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        evidence: 'retry_contrast',
        priorAttemptSummary: expect.stringContaining('User clicked Redo'),
      }),
      expect.any(Object)
    );
  });
});
