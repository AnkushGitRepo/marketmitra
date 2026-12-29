import {
  createUIMessageStream,
  streamText,
  type IdGenerator,
  type UIMessage,
  type UIMessageChunk,
  type UIMessageStreamOnEndCallback,
} from 'ai';
import { isHosted } from '@/lib/deployment-mode';
import { logEvent } from '@/lib/system/eventLog';
import { modelAvailability } from './modelAvailability';
import {
  RATE_LIMIT_COOLDOWN_MS,
  listUserAiKeySecrets,
  listUserAiKeys,
  markKeyCooldown,
  markKeyHealthy,
  markKeyInvalid,
  recordKeyUsage,
  type UserAiKeySecret,
  type UserAiKeyView,
} from './keyVault';
import {
  TASK_INTENT_LABELS,
  buildAvailableModelGroups,
  buildRouterCandidates,
  classifyProviderFailure,
  type AvailableProviderGroup,
  type RoutedCandidate,
  type RoutedTurnMetadata,
  type TaskIntent,
} from './modelRouterLogic';
import { isAiProvider } from './providerCatalog';
import { normalizeAiError } from './generate';
import type { AiConfig } from './providers';
import { PROVIDERS } from './providerCatalog';

export * from './modelRouterLogic';

type ReadResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown };

/**
 * A failed read is not the same as an empty list (#753): only an empty list means "add your key". The failure is kept so a
 * self-hosted install can still use its environment key, and is thrown when there is nothing else to use.
 */
async function readOrFailure<T>(read: () => Promise<T>): Promise<ReadResult<T>> {
  try {
    return { ok: true, value: await read() };
  } catch (error) {
    return { ok: false, error };
  }
}

async function loadSecretsWithEnvFallback(userId: string): Promise<UserAiKeySecret[]> {
  const stored = await readOrFailure(() => listUserAiKeySecrets(userId));
  if (stored.ok && stored.value.length > 0) return stored.value;

  if (!isHosted()) {
    const provider = process.env.AI_PROVIDER;
    const apiKey = process.env.AI_API_KEY;
    if (isAiProvider(provider) && apiKey) {
      return [
        {
          id: '',
          provider,
          label: `${PROVIDERS[provider].label} (env)`,
          apiKey,
          model: process.env.AI_MODEL?.trim() || null,
          priority: 1,
          isEnabled: true,
          status: 'active',
          cooldownUntil: null,
          lastError: null,
          requestCountToday: 0,
          lastUsedAt: null,
        },
      ];
    }
  }
  if (!stored.ok) throw stored.error;
  return [];
}

/** Resolves ordered `(key, model)` candidates for one chat turn. */
export async function resolveModelCandidates(
  userId: string,
  opts: {
    readonly selection?: string | null;
    readonly intent: TaskIntent;
    readonly requiresFiles?: boolean;
  }
): Promise<RoutedCandidate[]> {
  const secrets = await loadSecretsWithEnvFallback(userId);
  return buildRouterCandidates(secrets, {
    selection: opts.selection,
    intent: opts.intent,
    requiresFiles: opts.requiresFiles,
  });
}

/** Returns grouped available models for the Mitra Composer selector pill. */
export async function getAvailableModelsForUser(userId: string): Promise<{
  readonly hasKeys: boolean;
  readonly groups: readonly AvailableProviderGroup[];
}> {
  const stored = await readOrFailure(() => listUserAiKeys(userId));
  if (stored.ok && stored.value.length > 0) {
    return { hasKeys: true, groups: buildAvailableModelGroups(stored.value) };
  }
  if (!isHosted() && isAiProvider(process.env.AI_PROVIDER) && process.env.AI_API_KEY) {
    const nowIso = new Date().toISOString();
    const envView: UserAiKeyView = {
      id: 'env',
      provider: process.env.AI_PROVIDER,
      label: `${PROVIDERS[process.env.AI_PROVIDER].label} (env)`,
      maskedKey: '••••env',
      model: process.env.AI_MODEL?.trim() || null,
      priority: 1,
      isEnabled: true,
      status: 'active',
      cooldownUntil: null,
      lastError: null,
      requestCountToday: 0,
      lastUsedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    return { hasKeys: true, groups: buildAvailableModelGroups([envView]) };
  }
  if (!stored.ok) throw stored.error;
  return { hasKeys: false, groups: [] };
}

export function candidateToAiConfig(candidate: RoutedCandidate, billTo?: string): AiConfig {
  return {
    ...(billTo ? { billTo } : {}),
    provider: candidate.provider,
    apiKey: candidate.apiKey,
    model: candidate.model,
  };
}

export function buildRoutedMetadata(candidate: RoutedCandidate, failedOverFrom?: string): RoutedTurnMetadata {
  return {
    provider: candidate.provider,
    model: candidate.model,
    modelLabel: candidate.modelLabel,
    intent: candidate.intent,
    intentLabel: TASK_INTENT_LABELS[candidate.intent],
    isAuto: candidate.isAuto,
    keyLabel: candidate.keyLabel,
    ...(failedOverFrom ? { failedOverFrom } : {}),
  };
}

/** Something the user will see or act on. Everything else is held back until this arrives, so an empty attempt can be replaced. */
function isContentChunk(chunk: UIMessageChunk): boolean {
  if (chunk.type === 'text-delta') return chunk.delta.trim().length > 0;
  return chunk.type.startsWith('tool-') || chunk.type.startsWith('data-') || chunk.type.startsWith('source-') || chunk.type === 'file' || chunk.type === 'abort';
}

const EMPTY_REPLY_TEXT = 'The model returned an empty reply. Try again, or pick another model.';

export interface StreamWithFailoverOptions {
  readonly userId: string;
  readonly candidates: readonly RoutedCandidate[];
  readonly originalMessages?: UIMessage[];
  readonly generateId?: IdGenerator;
  readonly run: (candidate: RoutedCandidate) => ReturnType<typeof streamText>;
  readonly onCandidateUsed?: (candidate: RoutedCandidate) => void;
  readonly onEnd?: UIMessageStreamOnEndCallback<UIMessage>;
  readonly errorText?: string;
}

/**
 * Executes `streamText` across ordered `(key, model)` candidates, transparently failing over
 * before the first visible chunk if a key hits HTTP 429 rate-limit, 401/403 auth, or 404 model errors.
 */
export function createFailoverUIMessageStream(opts: StreamWithFailoverOptions): ReadableStream<UIMessageChunk> {
  const { userId, originalMessages, generateId, run, onCandidateUsed, onEnd, errorText } = opts;

  return createUIMessageStream<UIMessage>({
    originalMessages,
    generateId,
    onEnd,
    onError: (err) => {
      const detail = err instanceof Error ? err.message : String(err);
      const redact = (text: string) => opts.candidates.reduce((t, c) => t.split(c.apiKey || '[key]').join('[key]'), text);
      void logEvent({ level: 'error', source: 'api:mitra/messages', message: `Mitra chat stream failed: ${redact(detail).slice(0, 400)}` });
      return errorText ?? 'The AI provider returned an error. Check your key and model in Settings, then try again.';
    },
    execute: async ({ writer }) => {
      // A model the provider just said it does not serve for this key is skipped for a while, across instances (#526); the last one is always kept.
      const candidates = await modelAvailability.filter(opts.candidates);
      let lastErrorText = errorText ?? 'The AI provider returned an error. Check your key and model in Settings, then try again.';
      let failedOverFrom: string | undefined;

      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        const hasMore = i < candidates.length - 1;
        let capturedRawError: unknown = null;
        let emittedVisible = false;
        const bufferedPrefix: UIMessageChunk[] = [];
        let shouldRetry = false;

        try {
          const result = run(candidate);
          const uiStream = result.toUIMessageStream({
            onError: (err) => {
              capturedRawError = err;
              return normalizeAiError(err, candidate.apiKey);
            },
          });

          const reader = uiStream.getReader();
          try {
            while (true) {
              const { done, value: chunk } = await reader.read();
              if (done) break;

              if (chunk.type === 'error') {
                const failureKind = classifyProviderFailure(capturedRawError ?? chunk.errorText);
                if (
                  !emittedVisible &&
                  hasMore &&
                  (failureKind === 'rate_limit' || failureKind === 'invalid_key' || failureKind === 'model_unavailable')
                ) {
                  shouldRetry = true;
                  lastErrorText = chunk.errorText;
                  if (failureKind === 'model_unavailable') await modelAvailability.markUnavailable(candidate);
                  if (candidate.keyId) {
                    if (failureKind === 'rate_limit') {
                      const until = new Date(Date.now() + RATE_LIMIT_COOLDOWN_MS);
                      void markKeyCooldown(userId, candidate.keyId, until, 'rate_limited').catch(() => undefined);
                    } else if (failureKind === 'invalid_key') {
                      void markKeyInvalid(userId, candidate.keyId, 'invalid_key').catch(() => undefined);
                    }
                  }
                  void logEvent({
                    level: 'warn',
                    source: 'ai:failover',
                    message: `Failing over from ${candidate.provider}/${candidate.model} (${failureKind})`,
                  });
                  failedOverFrom ??= candidate.modelLabel;
                  break;
                }

                for (const p of bufferedPrefix) writer.write(p);
                bufferedPrefix.length = 0;
                writer.write(chunk);
                return;
              }

              if (!emittedVisible && !isContentChunk(chunk)) {
                bufferedPrefix.push(chunk);
                continue;
              }

              if (!emittedVisible) {
                emittedVisible = true;
                for (const p of bufferedPrefix) writer.write(p);
                bufferedPrefix.length = 0;
                writer.write({
                  type: 'message-metadata',
                  messageMetadata: { routed: buildRoutedMetadata(candidate, failedOverFrom) },
                });
                onCandidateUsed?.(candidate);
                if (candidate.keyId) {
                  void recordKeyUsage(userId, candidate.keyId).catch(() => undefined);
                  void markKeyHealthy(userId, candidate.keyId).catch(() => undefined);
                }
              }

              writer.write(chunk);
            }
          } finally {
            reader.releaseLock();
          }

          if (!shouldRetry) {
            if (emittedVisible) return;
            // The attempt finished with nothing to show (#585): try the next model, and say so if there is none.
            void logEvent({ level: 'warn', source: 'ai:failover', message: `Empty reply from ${candidate.provider}/${candidate.model}` });
            lastErrorText = EMPTY_REPLY_TEXT;
            if (hasMore) continue;
            break;
          }
        } catch (err) {
          const failureKind = classifyProviderFailure(err);
          lastErrorText = normalizeAiError(err, candidate.apiKey);
          if (
            !emittedVisible &&
            hasMore &&
            (failureKind === 'rate_limit' || failureKind === 'invalid_key' || failureKind === 'model_unavailable')
          ) {
            if (failureKind === 'model_unavailable') await modelAvailability.markUnavailable(candidate);
            if (candidate.keyId) {
              if (failureKind === 'rate_limit') {
                void markKeyCooldown(userId, candidate.keyId, new Date(Date.now() + RATE_LIMIT_COOLDOWN_MS), 'rate_limited').catch(
                  () => undefined
                );
              } else if (failureKind === 'invalid_key') {
                void markKeyInvalid(userId, candidate.keyId, 'invalid_key').catch(() => undefined);
              }
            }
            failedOverFrom ??= candidate.modelLabel;
            continue;
          }
          writer.write({ type: 'error', errorText: lastErrorText });
          return;
        }
      }

      writer.write({ type: 'error', errorText: lastErrorText });
    },
  });
}
