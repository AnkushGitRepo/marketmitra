import { describe, expect, it, vi } from 'vitest';
import type { UIMessageChunk } from 'ai';
import type { UserAiKeySecret, UserAiKeyView } from './keyVaultLogic';
import {
  buildAvailableModelGroups,
  buildRouterCandidates,
  classifyModelTier,
  classifyProviderFailure,
  classifyTaskIntent,
  pickAutoModelForKey,
} from './modelRouterLogic';

const now = new Date('2026-12-09T10:00:00.000Z');

function makeSecret(overrides: Partial<UserAiKeySecret> = {}): UserAiKeySecret {
  return {
    id: 'k1',
    provider: 'gemini',
    label: 'Gemini Primary',
    apiKey: 'AIzaTest1234',
    model: null,
    priority: 1,
    isEnabled: true,
    status: 'active',
    cooldownUntil: null,
    lastError: null,
    requestCountToday: 0,
    lastUsedAt: null,
    ...overrides,
  };
}

describe('classifyTaskIntent', () => {
  it('routes slash commands to expected intents', () => {
    expect(classifyTaskIntent('run', '/create-skill')).toBe('skill_authoring');
    expect(classifyTaskIntent('run', '/portfolio-health')).toBe('portfolio_math');
    expect(classifyTaskIntent('run', '/ipo')).toBe('deep_research');
    expect(classifyTaskIntent('run', '/bullion')).toBe('quick_lookup');
  });

  it('detects portfolio math and deep research prompts without slash commands', () => {
    expect(classifyTaskIntent('Calculate my STCG tax and SIP XIRR')).toBe('portfolio_math');
    expect(classifyTaskIntent('Compare HDFC Bank vs ICICI Bank quarterly earnings and litigation')).toBe('deep_research');
    expect(classifyTaskIntent('What is TCS share price?')).toBe('quick_lookup');
  });
});

describe('pickAutoModelForKey', () => {
  it('selects reasoning model for deep_research and fast model for quick_lookup', () => {
    const gemini = makeSecret({ provider: 'gemini', model: null });
    expect(classifyModelTier(pickAutoModelForKey(gemini, 'deep_research'))).toBe('reasoning');
    expect(classifyModelTier(pickAutoModelForKey(gemini, 'quick_lookup'))).toBe('fast');
  });
});

describe('buildRouterCandidates', () => {
  it('skips cooling, disabled, and invalid keys ahead of active backups', () => {
    const k1 = makeSecret({ id: 'k1', priority: 1, cooldownUntil: new Date(now.getTime() + 60_000) });
    const k2 = makeSecret({ id: 'k2', priority: 2, isEnabled: false });
    const k3 = makeSecret({ id: 'k3', priority: 3, lastError: 'invalid_key' });
    const k4 = makeSecret({ id: 'k4', priority: 4, label: 'Gemini Backup' });

    const candidates = buildRouterCandidates([k1, k2, k3, k4], {
      selection: 'auto',
      intent: 'quick_lookup',
      now,
    });
    expect(candidates[0]?.keyId).toBe('k4');
    expect(candidates.some((c) => c.keyId === 'k2' || c.keyId === 'k3')).toBe(false);
  });

  it('filters out providers that cannot read attachments when requiresFiles is true', () => {
    const groq = makeSecret({ id: 'g', provider: 'groq', priority: 1 });
    const claude = makeSecret({ id: 'c', provider: 'anthropic', priority: 2 });
    const candidates = buildRouterCandidates([groq, claude], {
      selection: 'auto',
      intent: 'deep_research',
      requiresFiles: true,
      now,
    });
    expect(candidates.every((c) => c.provider === 'anthropic')).toBe(true);
  });

  it('honors manual provider:model overrides and retains backup keys of that provider', () => {
    const g1 = makeSecret({ id: 'g1', provider: 'gemini', priority: 1 });
    const g2 = makeSecret({ id: 'g2', provider: 'gemini', priority: 2 });
    const o1 = makeSecret({ id: 'o1', provider: 'openai', priority: 3 });

    const candidates = buildRouterCandidates([g1, g2, o1], {
      selection: 'provider:gemini:gemini-4-carbon',
      intent: 'quick_lookup',
      now,
    });
    expect(candidates.map((c) => [c.keyId, c.model, c.isAuto])).toEqual([
      ['g1', 'gemini-4-carbon', false],
      ['g2', 'gemini-4-carbon', false],
    ]);
  });
});

describe('classifyProviderFailure', () => {
  it('classifies 429, 401, and 404 errors', () => {
    expect(classifyProviderFailure({ statusCode: 429, message: 'Too Many Requests' })).toBe('rate_limit');
    expect(classifyProviderFailure({ statusCode: 401, message: 'Invalid API key' })).toBe('invalid_key');
    expect(classifyProviderFailure({ statusCode: 404, message: 'Model not found' })).toBe('model_unavailable');
  });

  it('does not mark a key invalid because a request id or count contains 401 or 403', () => {
    expect(classifyProviderFailure({ statusCode: 500, message: 'Internal error, request req_4031 failed after 1403 tokens' })).toBe('other');
    expect(classifyProviderFailure('upstream failure id 2401abc')).toBe('other');
  });

  it('treats a model-scoped permission error as an unavailable model, not a bad key', () => {
    expect(classifyProviderFailure({ statusCode: 403, message: 'Permission denied: you cannot use this model on your tier' })).toBe('model_unavailable');
    expect(classifyProviderFailure({ statusCode: 403, message: 'Forbidden' })).toBe('invalid_key');
  });

  it('still reads the text when there is no status code', () => {
    expect(classifyProviderFailure(new Error('Incorrect API key provided'))).toBe('invalid_key');
    expect(classifyProviderFailure('429 Too Many Requests')).toBe('rate_limit');
  });
});

describe('buildAvailableModelGroups', () => {
  it('offers nothing for a key that cannot be decrypted', () => {
    const view = { id: '1', provider: 'gemini', isEnabled: true, status: 'undecryptable', model: null } as UserAiKeyView;
    expect(buildAvailableModelGroups([view])).toEqual([]);
  });

  it('groups models by provider with active key counts', () => {
    const views: UserAiKeyView[] = [
      {
        id: '1',
        provider: 'gemini',
        label: 'G1',
        maskedKey: 'AIza••••1',
        model: null,
        priority: 1,
        isEnabled: true,
        status: 'active',
        cooldownUntil: null,
        lastError: null,
        requestCountToday: 0,
        lastUsedAt: null,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
      {
        id: '2',
        provider: 'gemini',
        label: 'G2',
        maskedKey: 'AIza••••2',
        model: 'custom-gemini-exp',
        priority: 2,
        isEnabled: true,
        status: 'cooldown',
        cooldownUntil: new Date(now.getTime() + 60_000).toISOString(),
        lastError: 'rate_limited',
        requestCountToday: 4,
        lastUsedAt: now.toISOString(),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
    ];
    const groups = buildAvailableModelGroups(views);
    expect(groups).toHaveLength(1);
    expect(groups[0].activeKeyCount).toBe(1);
    expect(groups[0].totalKeyCount).toBe(2);
    expect(groups[0].models[0].model).toBe('custom-gemini-exp');
  });
});

describe('createFailoverUIMessageStream', () => {
  it('fails over from a 429 key to backup key before emitting visible content and attaches routed metadata', async () => {
    const markKeyCooldown = vi.fn().mockResolvedValue(undefined);
    const markKeyInvalid = vi.fn().mockResolvedValue(undefined);
    const markKeyHealthy = vi.fn().mockResolvedValue(undefined);
    const recordKeyUsage = vi.fn().mockResolvedValue(undefined);

    vi.doMock('./keyVault', () => ({
      RATE_LIMIT_COOLDOWN_MS: 900_000,
      listUserAiKeySecrets: vi.fn(),
      listUserAiKeys: vi.fn(),
      markKeyCooldown,
      markKeyInvalid,
      markKeyHealthy,
      recordKeyUsage,
    }));
    vi.doMock('@/lib/system/eventLog', () => ({ logEvent: vi.fn().mockResolvedValue(undefined) }));

    const { createFailoverUIMessageStream } = await import('./modelRouter');

    const c1 = {
      keyId: 'k1',
      keyLabel: 'Gemini 1',
      provider: 'gemini' as const,
      apiKey: 'k1-secret',
      model: 'gemini-3.8-flash',
      modelLabel: 'Gemini 3.8 Flash',
      isAuto: true,
      intent: 'quick_lookup' as const,
    };
    const c2 = {
      keyId: 'k2',
      keyLabel: 'Gemini 2',
      provider: 'gemini' as const,
      apiKey: 'k2-secret',
      model: 'gemini-3.8-flash',
      modelLabel: 'Gemini 3.8 Flash',
      isAuto: true,
      intent: 'quick_lookup' as const,
    };

    const used: string[] = [];
    const stream = createFailoverUIMessageStream({
      userId: 'u1',
      candidates: [c1, c2],
      onCandidateUsed: (c) => used.push(c.keyId ?? ''),
      run: (candidate) => {
        if (candidate.keyId === 'k1') {
          return {
            toUIMessageStream: () =>
              new ReadableStream<UIMessageChunk>({
                start(controller) {
                  controller.enqueue({ type: 'start' });
                  controller.enqueue({ type: 'error', errorText: 'HTTP 429 quota exceeded' });
                  controller.close();
                },
              }),
          } as never;
        }
        return {
          toUIMessageStream: () =>
            new ReadableStream<UIMessageChunk>({
              start(controller) {
                controller.enqueue({ type: 'start' });
                controller.enqueue({ type: 'text-start', id: 't1' });
                controller.enqueue({ type: 'text-delta', id: 't1', delta: 'Recovered reply' });
                controller.enqueue({ type: 'text-end', id: 't1' });
                controller.enqueue({ type: 'finish', finishReason: 'stop' });
                controller.close();
              },
            }),
        } as never;
      },
    });

    const reader = stream.getReader();
    const chunks: UIMessageChunk[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }

    expect(used).toEqual(['k2']);
    expect(markKeyCooldown).toHaveBeenCalledTimes(1);
    expect(recordKeyUsage).toHaveBeenCalledWith('u1', 'k2');
    const metaChunk = chunks.find((c) => c.type === 'message-metadata') as
      | { type: 'message-metadata'; messageMetadata: { routed: { failedOverFrom?: string; keyLabel: string } } }
      | undefined;
    expect(metaChunk?.messageMetadata.routed.keyLabel).toBe('Gemini 2');
    expect(metaChunk?.messageMetadata.routed.failedOverFrom).toBe('Gemini 3.8 Flash');
    expect(chunks.some((c) => c.type === 'text-delta' && c.delta === 'Recovered reply')).toBe(true);
    expect(chunks.some((c) => c.type === 'error')).toBe(false);
  });
});

describe('createFailoverUIMessageStream: a model the provider reports unavailable (#526)', () => {
  it('skips that model on the next turn instead of failing over every time', async () => {
    vi.resetModules(); // reload the router so this test's mocks (and a fresh availability memory) apply
    vi.doMock('./keyVault', () => ({
      RATE_LIMIT_COOLDOWN_MS: 900_000,
      listUserAiKeySecrets: vi.fn(),
      listUserAiKeys: vi.fn(),
      markKeyCooldown: vi.fn().mockResolvedValue(undefined),
      markKeyInvalid: vi.fn().mockResolvedValue(undefined),
      markKeyHealthy: vi.fn().mockResolvedValue(undefined),
      recordKeyUsage: vi.fn().mockResolvedValue(undefined),
    }));
    const logEvent = vi.fn().mockResolvedValue(undefined);
    vi.doMock('@/lib/system/eventLog', () => ({ logEvent }));

    const { createFailoverUIMessageStream } = await import('./modelRouter');

    const base = {
      keyId: 'kUnavail',
      keyLabel: 'Gemini Primary',
      provider: 'gemini' as const,
      apiKey: 'secret',
      isAuto: true,
      intent: 'quick_lookup' as const,
    };
    const flagship = { ...base, model: 'gemini-4-argon', modelLabel: 'Gemini 4 Argon' };
    const flash = { ...base, model: 'gemini-3.8-flash', modelLabel: 'Gemini 3.8 Flash' };

    const attempted: string[] = [];
    const runTurn = async () => {
      const stream = createFailoverUIMessageStream({
        userId: 'u1',
        candidates: [flagship, flash],
        run: (candidate) => {
          attempted.push(candidate.model);
          return {
            toUIMessageStream: () =>
              new ReadableStream<UIMessageChunk>({
                start(controller) {
                  controller.enqueue({ type: 'start' });
                  if (candidate.model === 'gemini-4-argon') {
                    controller.enqueue({ type: 'error', errorText: 'HTTP 404 models/gemini-4-argon is not found' });
                  } else {
                    controller.enqueue({ type: 'text-start', id: 't1' });
                    controller.enqueue({ type: 'text-delta', id: 't1', delta: 'ok' });
                    controller.enqueue({ type: 'text-end', id: 't1' });
                    controller.enqueue({ type: 'finish', finishReason: 'stop' });
                  }
                  controller.close();
                },
              }),
          } as never;
        },
      });
      const reader = stream.getReader();
      const chunks: UIMessageChunk[] = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      return chunks;
    };

    const first = await runTurn();
    expect(attempted).toEqual(['gemini-4-argon', 'gemini-3.8-flash']);
    expect(logEvent).toHaveBeenCalledTimes(1);
    const firstMeta = first.find((c) => c.type === 'message-metadata') as { messageMetadata: { routed: { failedOverFrom?: string } } };
    expect(firstMeta.messageMetadata.routed.failedOverFrom).toBe('Gemini 4 Argon');

    attempted.length = 0;
    logEvent.mockClear();
    const second = await runTurn();
    expect(attempted).toEqual(['gemini-3.8-flash']);
    expect(logEvent).not.toHaveBeenCalled();
    const secondMeta = second.find((c) => c.type === 'message-metadata') as { messageMetadata: { routed: { failedOverFrom?: string } } };
    expect(secondMeta.messageMetadata.routed.failedOverFrom).toBeUndefined();
    expect(second.some((c) => c.type === 'error')).toBe(false);
  });

  describe('a reply with nothing in it (#585)', () => {
    const candidate = (model: string) => ({
      keyId: '', provider: 'gemini' as const, model, modelLabel: model, keyLabel: 'k', apiKey: 'secret', isAuto: true, intent: 'quick_lookup' as const,
    });
    const reply = (text: string | null) =>
      ({
        toUIMessageStream: () =>
          new ReadableStream<UIMessageChunk>({
            start(controller) {
              controller.enqueue({ type: 'start' });
              controller.enqueue({ type: 'start-step' });
              if (text !== null) {
                controller.enqueue({ type: 'text-start', id: 't' });
                controller.enqueue({ type: 'text-delta', id: 't', delta: text });
                controller.enqueue({ type: 'text-end', id: 't' });
              }
              controller.enqueue({ type: 'finish-step' });
              controller.enqueue({ type: 'finish', finishReason: 'stop' });
              controller.close();
            },
          }),
      }) as never;
    const collect = async (replies: Record<string, string | null>) => {
      const { createFailoverUIMessageStream } = await import('./modelRouter');
      const stream = createFailoverUIMessageStream({
        userId: 'u1',
        candidates: Object.keys(replies).map(candidate),
        run: (c) => reply(replies[c.model]),
      });
      const chunks: UIMessageChunk[] = [];
      const reader = stream.getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) chunks.push(r.value);
      return chunks;
    };

    it('tries the next model', async () => {
      const chunks = await collect({ 'empty-a': null, 'full-b': 'ok' });
      expect(chunks.filter((c) => c.type === 'text-delta')).toHaveLength(1);
      expect(chunks.filter((c) => c.type === 'start')).toHaveLength(1);
      expect(chunks.some((c) => c.type === 'error')).toBe(false);
    });

    it('says so when no model replies', async () => {
      const chunks = await collect({ 'empty-c': null });
      expect(chunks.find((c) => c.type === 'error')).toMatchObject({ errorText: expect.stringContaining('empty reply') });
    });
  });
});
