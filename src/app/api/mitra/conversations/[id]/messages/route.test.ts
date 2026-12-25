import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UIMessage } from 'ai';

const h = vi.hoisted(() => ({
  getCurrentUserId: vi.fn<() => Promise<string | null>>(),
  getConversation: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  loadMessages: vi.fn<(...args: unknown[]) => Promise<UIMessage[]>>(),
  appendMessages: vi.fn<(...args: unknown[]) => Promise<boolean>>(),
  planReplacement: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  replaceMessages: vi.fn<(...args: unknown[]) => Promise<boolean>>(),
  buildPlatformApiTools: vi.fn<(...args: unknown[]) => Record<string, never>>(() => ({})),
  reply: { finishReason: 'stop' as string | undefined },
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
  planReplacement: h.planReplacement,
  replaceMessages: h.replaceMessages,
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
      onEnd?: (ev: { responseMessage: UIMessage; isAborted: boolean; finishReason: string | undefined }) => Promise<void>;
    }) => {
      opts.run(opts.candidates[0]);
      // Like the SDK: onEnd is awaited before the stream closes.
      return new ReadableStream({
        async start(controller) {
          await opts.onEnd?.({
            responseMessage: { id: 'a-new', role: 'assistant', parts: [{ type: 'text', text: 'Fresh reply' }] },
            isAborted: false,
            finishReason: h.reply.finishReason,
          });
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
vi.mock('@/lib/ai/platformApiTools', () => ({ PLATFORM_CATALOG_TEXT: '', buildPlatformApiTools: h.buildPlatformApiTools }));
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
  h.replaceMessages.mockResolvedValue(true);
  h.reply.finishReason = 'stop';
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
  const reply = { id: 'a-new', role: 'assistant', parts: [{ type: 'text', text: 'Fresh reply' }] };
  const edited: UIMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Edited question' }] };
  const editBody = { mode: 'edit', targetMessageId: 'u1', message: edited };

  it('saves an edited message with its reply, replacing the old turn only at the end', async () => {
    h.planReplacement.mockResolvedValue({ remaining: [], replacedIds: ['u1', 'a1'] });
    const res = await POST(req(editBody), ctx());
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain('could not be saved');
    expect(h.planReplacement).toHaveBeenCalledWith('user-1', 'c1', 'u1', 'user');
    expect(h.replaceMessages).toHaveBeenCalledWith('user-1', 'c1', ['u1', 'a1'], [edited, reply]);
    expect(h.appendMessages).not.toHaveBeenCalled();
  });

  // A provider error part-way through ends the stream with no finish reason.
  it.each(['error', undefined])('changes nothing stored when the new reply fails (finish reason %s)', async (reason) => {
    h.planReplacement.mockResolvedValue({ remaining: [baseHistory[0]], replacedIds: ['a1'] });
    h.reply.finishReason = reason;
    await (await POST(req({ mode: 'redo', targetMessageId: 'a1', message: baseHistory[0] }), ctx())).text();
    expect(h.replaceMessages).not.toHaveBeenCalled();
    expect(h.appendMessages).not.toHaveBeenCalled();
    expect(h.feedbackStore.upsertIfMissing).not.toHaveBeenCalled();
  });

  it.each([
    ['returns false', () => h.appendMessages.mockResolvedValueOnce(true).mockResolvedValueOnce(false)],
    ['throws', () => h.appendMessages.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('down'))],
  ])('tells the user when saving the reply %s', async (_label, arrange) => {
    arrange();
    const res = await POST(req({ message: { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Next' }] } }), ctx());
    expect(await res.text()).toContain('could not be saved');
  });

  it('rejects editing anything but the last user message', async () => {
    h.planReplacement.mockResolvedValue(null);
    const res = await POST(
      req({ mode: 'edit', targetMessageId: 'u-old', message: { id: 'u-old', role: 'user', parts: [{ type: 'text', text: 'Old' }] } }),
      ctx()
    );
    expect(res.status).toBe(409);
  });

  it('supports redo: rejects repetition via redoContext, bumps temperature, records negative feedback, and feeds reflection', async () => {
    h.planReplacement.mockResolvedValue({ remaining: [baseHistory[0]], replacedIds: ['a1'] });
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
    await res.text();
    expect(h.planReplacement).toHaveBeenCalledWith('user-1', 'c1', 'a1', 'assistant');
    expect(h.replaceMessages).toHaveBeenCalledWith('user-1', 'c1', ['a1'], [reply]);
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

describe('where the caller cookie is sent (#753)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uses the configured app origin, never the one named by the request', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.com/');
    const prefs = await h.getPreferences();
    h.getPreferences.mockResolvedValue({ chat: { ...prefs.chat, platformAccess: true } });
    const request = new Request('https://evil.example/api/mitra/conversations/c1/messages', {
      method: 'POST',
      headers: { cookie: '__session=abc' },
      body: JSON.stringify({ message: { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Next' }] } }),
    });
    await (await POST(request, ctx())).text();
    expect(h.buildPlatformApiTools).toHaveBeenCalledWith({ origin: 'https://app.example.com', cookie: '__session=abc' });
  });
});
