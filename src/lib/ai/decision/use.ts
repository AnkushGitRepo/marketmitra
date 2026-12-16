import { listUserAiKeySecrets } from '@/lib/ai/keyVault';
import { getUserAiConfig } from '@/lib/ai/userAiConfig';
import { speechKeysFrom } from '@/lib/speech/keys';
import { logEvent, type LogEventInput } from '@/lib/system/eventLog';
import type { PromptMode } from '@/lib/ai/promptMode';
import type { TaskIntent } from '../modelRouterLogic';
import { askDecision, type DecisionRequest, type DecisionResult } from './client';
import {
  adviceFrom,
  adviceRequest,
  intentFrom,
  intentRequest,
  tonesFrom,
  toneRequest,
  type AdviceVerdict,
  type DecisionTask,
  type ItemTone,
  type ToneItem,
} from './tasks';
import type { DecisionError } from './client';

// Where the Decision model is used (#561, ADR 0104). Every function is opt-in per user, uses only the user's own Gemini key, and falls
// back to what the app did before on any problem, so a missing key or a failed call never changes behaviour or delays a chat for long.

export interface DecisionDeps {
  readonly getKey: (userId: string) => Promise<string | null>;
  readonly ask: (req: DecisionRequest) => Promise<DecisionResult>;
  readonly log: (event: LogEventInput) => Promise<void>;
}

/** The user's usable Gemini key (a Decision call is billed to it), or the self-host environment key. */
export async function getGeminiKey(userId: string): Promise<string | null> {
  const [stored, env] = await Promise.all([listUserAiKeySecrets(userId).catch(() => []), getUserAiConfig(userId).catch(() => null)]);
  // The speech helper is the one place that knows which keys are usable and not marked invalid; Gemini is one of its providers.
  return speechKeysFrom(stored, env).get('gemini') ?? null;
}

export const defaultDeps: DecisionDeps = { getKey: getGeminiKey, ask: (req) => askDecision(req), log: logEvent };

async function run(userId: string, task: DecisionTask, deps: DecisionDeps, timeoutMs?: number): Promise<DecisionResult | null> {
  const apiKey = await deps.getKey(userId);
  if (!apiKey) return null;
  return deps.ask({ apiKey, ...task, timeoutMs });
}

export interface RefineIntentInput {
  readonly userId: string;
  readonly enabled: boolean;
  readonly prompt: string;
  readonly heuristic: TaskIntent;
  readonly slashCommand?: string | null;
}

/** The routing intent: the Decision model's confident answer when the user opted in, otherwise the rule-based one. Waits at most 3 seconds. */
export async function refineTaskIntent(input: RefineIntentInput, deps: DecisionDeps = defaultDeps): Promise<TaskIntent> {
  if (!input.enabled || input.slashCommand?.trim()) return input.heuristic;
  try {
    const result = await run(input.userId, intentRequest(input.prompt), deps, 3_000);
    return (result?.ok ? intentFrom(result.answers) : null) ?? input.heuristic;
  } catch {
    return input.heuristic;
  }
}

export interface AdviceCheckInput {
  readonly userId: string;
  readonly enabled: boolean;
  readonly promptMode: PromptMode;
  readonly reply: string;
}

const MIN_REPLY_CHARS = 40;

/**
 * A second line behind the guardrail: scores a finished reply for investment advice and logs a warning, with the probability and never the
 * text, when it reads as advice. It cannot change a reply that was already streamed. Skipped in unrestricted mode, where verdicts are allowed.
 */
export async function checkReplyForAdvice(input: AdviceCheckInput, deps: DecisionDeps = defaultDeps): Promise<AdviceVerdict | null> {
  if (!input.enabled || input.promptMode !== 'guarded' || input.reply.trim().length < MIN_REPLY_CHARS) return null;
  try {
    const result = await run(input.userId, adviceRequest(input.reply), deps);
    if (!result?.ok) return null;
    const verdict = adviceFrom(result.answers);
    if (verdict.flagged) {
      await deps.log({
        level: 'warn',
        source: 'mitra:advice-check',
        message: `Guarded reply may read as investment advice (probability ${verdict.probability?.toFixed(2)})`,
      });
    }
    return verdict;
  } catch {
    return null;
  }
}

export type ScoreHeadlinesResult =
  | { readonly ok: true; readonly tones: readonly ItemTone[] }
  | { readonly ok: false; readonly error: 'no_key' | DecisionError };

/** Re-reads the tone of up to a screenful of headlines with the user's Gemini key. Headlines the model is unsure about are left out. */
export async function scoreHeadlines(userId: string, items: readonly ToneItem[], deps: DecisionDeps = defaultDeps): Promise<ScoreHeadlinesResult> {
  if (items.length === 0) return { ok: true, tones: [] };
  try {
    const result = await run(userId, toneRequest(items), deps, 15_000);
    if (!result) return { ok: false, error: 'no_key' };
    return result.ok ? { ok: true, tones: tonesFrom(items, result.answers) } : { ok: false, error: result.error };
  } catch {
    return { ok: false, error: 'provider_error' };
  }
}
