import { z } from 'zod';

// A small typed client for the Gemini Decisions API (#561, ADR 0104). `gemini-decision-2` does not write text: it answers yes/no,
// multiple-choice and rubric questions about an input with probabilities, at $0.10 per 1M input tokens and no output tokens.
// Docs: aistudio.google.com/docs/decisions-api. Always the user's own Gemini key; never throws.

export const DECISION_MODEL = 'gemini-decision-2';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const DEFAULT_TIMEOUT_MS = 8_000;

export type DecisionQuestion =
  | { readonly type: 'noul'; readonly instructions: string; readonly criteria?: { readonly true_description: string; readonly false_description: string } }
  | { readonly type: 'choice'; readonly instructions: string; readonly criteria: Readonly<Record<string, string>> }
  | { readonly type: 'score'; readonly instructions: string; readonly criteria: readonly string[] };

const answerSchema = z.discriminatedUnion('type', [
  // For a noul question `noul` is the probability of YES; the probability of no is 1 - noul. It spans the full 0 to 1 range on Decision 2.
  z.object({ type: z.literal('noul'), noul: z.number().min(0).max(1), confidence: z.number() }),
  z.object({ type: z.literal('choice'), choice: z.string(), confidence: z.number(), probabilities: z.record(z.string(), z.number()).optional() }),
  z.object({ type: z.literal('score'), score: z.number(), confidence: z.number() }),
]);

const responseSchema = z.object({ answers: z.record(z.string(), answerSchema) });

export type DecisionAnswer = z.infer<typeof answerSchema>;
export type DecisionAnswers = Readonly<Record<string, DecisionAnswer>>;

export type DecisionError = 'empty_input' | 'invalid_key' | 'unavailable' | 'rate_limited' | 'provider_error' | 'bad_response';

export type DecisionResult = { readonly ok: true; readonly answers: DecisionAnswers } | { readonly ok: false; readonly error: DecisionError };

export interface DecisionRequest {
  readonly apiKey: string;
  readonly input: string;
  readonly questions: Readonly<Record<string, DecisionQuestion>>;
  readonly timeoutMs?: number;
}

/** Asks the questions about the input. An error is a short code; neither the key, the input nor the provider's error text is returned. */
export async function askDecision(req: DecisionRequest, fetchFn: typeof fetch = fetch): Promise<DecisionResult> {
  if (!req.input.trim()) return { ok: false, error: 'empty_input' };
  try {
    const res = await fetchFn(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': req.apiKey },
      body: JSON.stringify({ model: DECISION_MODEL, input: req.input, questions: req.questions }),
      signal: AbortSignal.timeout(req.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'invalid_key' };
    if (res.status === 404) return { ok: false, error: 'unavailable' };
    if (res.status === 429) return { ok: false, error: 'rate_limited' };
    if (!res.ok) return { ok: false, error: 'provider_error' };
    const parsed = responseSchema.safeParse(await res.json().catch(() => null));
    return parsed.success ? { ok: true, answers: parsed.data.answers } : { ok: false, error: 'bad_response' };
  } catch {
    return { ok: false, error: 'provider_error' };
  }
}
