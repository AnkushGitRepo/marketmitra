import { generateText, hasToolCall, NoObjectGeneratedError, Output, stepCountIs, streamText, type ModelMessage, type StopCondition, type ToolSet } from 'ai';
import type { z } from 'zod';
import { isToolOutputFailure } from '@/lib/mitra-harness/ledger';
import { recoverObject } from './jsonRecovery';
import { type AiConfig } from './providers';
import { resolveModel } from './models';

/**
 * A log-safe summary of a failed model call: the error type and HTTP status only. The user-facing message (`normalizeAiError`) can embed the
 * provider's response body, which may contain prompt or completion fragments, so it is never written to logs.
 */
export function failureSummary(err: unknown): string {
  const e = err as { name?: unknown; statusCode?: unknown; status?: unknown } | null;
  const name = typeof e?.name === 'string' && /^[A-Za-z0-9_.]{1,60}$/.test(e.name) ? e.name : 'Error';
  const code = typeof e?.statusCode === 'number' ? e.statusCode : typeof e?.status === 'number' ? e.status : null;
  return code === null ? name : `${name} (HTTP ${code})`;
}

function logFailure(label: string, err: unknown): void {
  console.error(`[ai] ${label}: ${failureSummary(err)}`);
}

/** How hard a Gemini thinking model reasons before it writes; honoured for Gemini only. */
export type ThinkingLevel = 'low' | 'medium' | 'high';

export interface GenerateResult {
  ok: true;
  text: string;
  model: string;
  /** Why the model stopped ("stop", "length" when it hit the token cap, ...). Useful when a reply cannot be parsed. */
  finishReason?: string;
}

export interface GenerateError {
  ok: false;
  error: string;
}

// Gemini 2.5 / 3.x are "thinking" models — a small output budget can be
// spent entirely on hidden reasoning tokens, leaving zero visible text.
// Keep this comfortably above the reasoning overhead.
const MAX_OUTPUT_TOKENS = 2048;

/**
 * One non-streaming text generation. Never throws — provider/auth errors
 * (bad key, quota, model not found) come back as `{ ok: false, error }`
 * so route handlers can return a clean 4xx/5xx. The error string carries
 * the provider's own message when it's short enough to be useful.
 */
export async function generateInsightText(
  config: AiConfig,
  system: string,
  prompt: string,
  opts: { maxOutputTokens?: number; tools?: ToolSet; thinkingLevel?: ThinkingLevel; abortSignal?: AbortSignal } = {}
): Promise<GenerateResult | GenerateError> {
  try {
    const model = resolveModel(config);
    const { text, finishReason } = await generateText({
      model,
      system,
      prompt,
      temperature: 0.4,
      maxOutputTokens: opts.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
      abortSignal: opts.abortSignal,
      ...(opts.tools ? { tools: opts.tools } : {}),
      ...(opts.thinkingLevel && config.provider === 'gemini' ? { providerOptions: { google: { thinkingConfig: { thinkingLevel: opts.thinkingLevel } } } } : {}),
    });
    const clean = text.trim();
    if (!clean) {
      return {
        ok: false,
        error: `The model returned no text (finish reason: ${finishReason}). Try a different model.`,
      };
    }
    return { ok: true, text: clean, model: config.model?.trim() || `${config.provider} (default)`, finishReason };
  } catch (err) {
    logFailure('generation failed', err);
    return { ok: false, error: normalizeAiError(err, config.apiKey) };
  }
}

export interface ObjectResult<T> {
  ok: true;
  object: T;
  model: string;
  finishReason?: string;
}

/**
 * One generation constrained to a schema (the provider is asked for JSON that matches it), for replies the app must parse. Plain
 * "reply with JSON" instructions are not reliable: a model can answer with a markdown report instead (seen with the analyst dossier, #128).
 * Never throws; a provider that cannot do structured output comes back as `{ ok: false, error }` so the caller can fall back to text.
 */
export async function generateInsightObject<S extends z.ZodTypeAny>(
  config: AiConfig,
  system: string,
  prompt: string,
  schema: S,
  opts: { maxOutputTokens?: number } = {}
): Promise<ObjectResult<z.infer<S>> | GenerateError> {
  try {
    const model = resolveModel(config);
    const { output, finishReason } = await generateText({
      model,
      system,
      prompt,
      temperature: 0.4,
      maxOutputTokens: opts.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
      output: Output.object({ schema }),
    });
    return { ok: true, object: output as z.infer<S>, model: config.model?.trim() || `${config.provider} (default)`, finishReason };
  } catch (err) {
    // A reply that is correct JSON in a markdown fence (common with free models) is accepted, not thrown away (#314).
    if (NoObjectGeneratedError.isInstance(err)) {
      const recovered = recoverObject(err.text, schema);
      if (recovered !== null) {
        return { ok: true, object: recovered, model: config.model?.trim() || `${config.provider} (default)`, finishReason: err.finishReason };
      }
    }
    logFailure('structured generation failed', err);
    return { ok: false, error: normalizeAiError(err, config.apiKey) };
  }
}

export interface StreamChatToolOutcome {
  readonly name: string;
  readonly count: number;
  readonly failed: number;
}

export interface StreamChatFinish {
  readonly text: string;
  readonly stepsCount?: number;
  readonly finishReason?: string;
  readonly toolCalls?: readonly StreamChatToolOutcome[];
}

export interface StreamChatOptions {
  /** When set, the model runs a tool-calling loop with these tools
   *  (Phase 10 / ADR 0020). `maxSteps` bounds the loop. */
  tools?: ToolSet;
  maxSteps?: number;
  /** Ends the turn as soon as the model calls this tool (e.g. `ask_user`, which waits for the user's answer). */
  stopAfterTool?: string;
  /** The model must call this tool instead of replying in text. */
  forceTool?: string;
  /** Further conditions that end the loop, for a tool whose result decides (e.g. a card that is now waiting for the user). */
  stopWhen?: readonly StopCondition<ToolSet>[];
  /** Overrides the default output cap (long-form surfaces such as the Mitra workspace). */
  maxOutputTokens?: number;
  /** Overrides default sampling temperature (0.4); used on Redo turns to avoid repeating the prior answer. */
  temperature?: number;
  /** Called once each generation step completes (useful for tracking step progress on aborts). */
  onStepEnd?: () => void;
  /** Called once the full assistant reply is known (after any tool
   *  steps) — used to persist the turn. Must not throw. */
  onFinish?: (result: StreamChatFinish) => void | Promise<void>;
}

function summarizeStepTools(
  steps: readonly { content: readonly { type: string; toolName?: string; output?: unknown }[] }[]
): StreamChatToolOutcome[] {
  const counts = new Map<string, { count: number; failed: number }>();
  for (const step of steps) {
    for (const part of step.content) {
      if (typeof part.toolName !== 'string') continue;
      if (part.type === 'tool-call') {
        const prev = counts.get(part.toolName) ?? { count: 0, failed: 0 };
        counts.set(part.toolName, { count: prev.count + 1, failed: prev.failed });
      } else if (part.type === 'tool-error' || (part.type === 'tool-result' && isToolOutputFailure(part.output))) {
        const prev = counts.get(part.toolName) ?? { count: 0, failed: 0 };
        counts.set(part.toolName, { count: prev.count, failed: prev.failed + 1 });
      }
    }
  }
  return [...counts.entries()].map(([name, stats]) => ({ name, count: stats.count, failed: stats.failed }));
}

/**
 * Streaming multi-turn generation for the Mitra chat widget. Returns the
 * AI SDK stream result; the route handler turns it into a `text/plain`
 * streamed response with `.toTextStreamResponse()`. `resolveModel` can
 * throw for a malformed config — the caller wraps this in try/catch and
 * returns a clean 502 before the stream starts.
 *
 * With `opts.tools`, the model may call tools between text output; the
 * stream still emits only the assistant's text (tool steps are internal).
 */
export function streamChat(
  config: AiConfig,
  system: string,
  messages: ModelMessage[],
  opts: StreamChatOptions = {}
): ReturnType<typeof streamText> {
  const model = resolveModel(config);
  const hasTools = opts.tools && Object.keys(opts.tools).length > 0;
  return streamText({
    model,
    system,
    messages,
    temperature: opts.temperature ?? 0.4,
    maxOutputTokens: opts.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
    ...(hasTools
      ? {
          tools: opts.tools,
          ...(opts.forceTool ? { toolChoice: { type: 'tool' as const, toolName: opts.forceTool } } : {}),
          stopWhen: [stepCountIs(opts.maxSteps ?? 5), ...(opts.stopAfterTool ? [hasToolCall(opts.stopAfterTool)] : []), ...(opts.stopWhen ?? [])],
        }
      : {}),
    ...(opts.onStepEnd ? { onStepEnd: () => opts.onStepEnd?.() } : {}),
    ...(opts.onFinish
      ? {
          onEnd: ({ text, steps, finishReason }) =>
            opts.onFinish?.({
              text,
              stepsCount: steps.length,
              finishReason,
              toolCalls: summarizeStepTools(steps),
            }),
        }
      : {}),
  });
}

/**
 * A cheap round-trip for "Test & save". Only cares whether the call
 * *authenticates and returns* — an empty completion (a thinking model
 * hitting the token cap on "Say OK") still proves the key works, so it
 * does not go through `generateInsightText`'s empty-text check.
 */
export async function validateAiKey(config: AiConfig): Promise<GenerateError | { ok: true }> {
  try {
    const model = resolveModel(config);
    await generateText({ model, prompt: 'Say OK.', maxOutputTokens: 16 });
    return { ok: true };
  } catch (err) {
    logFailure('key validation failed', err);
    return { ok: false, error: normalizeAiError(err, config.apiKey) };
  }
}

/** Pull the most informative text out of an AI SDK / fetch error shape. */
function extractMessage(err: unknown): string {
  if (typeof err === 'string') return err;
  if (!err || typeof err !== 'object') return String(err ?? '');
  const e = err as Record<string, unknown>;
  const parts: string[] = [];
  const push = (v: unknown) => {
    if (typeof v === 'string' && v.trim()) parts.push(v.trim());
  };
  push(e.message);
  push(e.responseBody); // APICallError
  push(e.data);
  if (typeof e.statusCode === 'number') parts.push(`HTTP ${e.statusCode}`);
  if (e.cause && typeof e.cause === 'object') push((e.cause as Record<string, unknown>).message);
  return parts.join(' | ');
}

/** A message for the user. `apiKey`, when given, is removed from the provider's own text before it is shortened. */
export function normalizeAiError(err: unknown, apiKey?: string): string {
  const raw = extractMessage(err);
  const msg = (apiKey ? raw.split(apiKey).join('[key]') : raw).slice(0, 500);
  let base: string;
  if (/api[_ ]?key|unauthor|401|permission|invalid.*credential|api key not valid/i.test(msg)) {
    base = 'That API key was rejected by the provider. Check the key and that it matches the selected provider.';
  } else if (/quota|rate.?limit|429|resource.?exhausted/i.test(msg)) {
    base = 'The provider returned a rate-limit / quota error. Try again shortly.';
  } else if (/overloaded|high demand|503|unavailable|try again later/i.test(msg)) {
    // Checked before the "model not found" bucket below — Google's overload
    // message ("This model is currently experiencing high demand...")
    // literally contains the word "model", so without this branch first it
    // was misclassified as a missing-model error even though picking a
    // different model wouldn't help; the provider is just temporarily busy.
    base = 'The provider is temporarily overloaded. This usually clears up within a minute or two — try again shortly.';
  } else if (/\bmodel\b|not found|404/i.test(msg)) {
    base = 'The provider could not find that model. Pick a different one from the dropdown, or leave it on the default.';
  } else {
    base = 'The AI request failed.';
  }
  return msg ? `${base} (provider said: ${msg})` : base;
}
