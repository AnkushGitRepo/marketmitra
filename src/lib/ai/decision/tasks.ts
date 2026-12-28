import type { TaskIntent } from '../modelRouterLogic';
import type { DecisionAnswers, DecisionQuestion } from './client';

// What we ask the Decision model, and how its probabilities become decisions (#561, ADR 0104). Pure: no network, no clock.

export interface DecisionTask {
  readonly input: string;
  readonly questions: Readonly<Record<string, DecisionQuestion>>;
}

/** Below this the model is guessing, so the existing rule-based answer is kept. Decision 2 reports up to 1.0, so this is tuned for it, not Decision 1's 0.99 ceiling. */
export const MIN_CONFIDENCE = 0.6;
/** A reply is flagged when the probability that it gives advice is at least this. */
export const ADVICE_FLAG_AT = 0.7;
const MAX_REPLY_CHARS = 12_000;

// ---- Router: which kind of turn is this? ----

const INTENTS: Readonly<Record<TaskIntent, string>> = {
  quick_lookup: 'A short factual question: a price, a ratio, a definition, one stock or one fact.',
  deep_research: 'Needs research or comparison: filings, an IPO, valuation, earnings, a company or sector deep dive, a long analysis.',
  portfolio_math: "About the user's own portfolio or holdings: allocation, tax, XIRR, SIP, rebalancing, drawdown.",
  skill_authoring: 'The user wants to create or change a reusable skill.',
};

export function intentRequest(prompt: string): DecisionTask {
  return {
    input: prompt.slice(0, MAX_REPLY_CHARS),
    questions: { intent: { type: 'choice', instructions: 'What kind of request is this message to a markets assistant?', criteria: INTENTS } },
  };
}

/** The intent when the answer is confident and one we know, otherwise null (keep the rule-based intent). */
export function intentFrom(answers: DecisionAnswers): TaskIntent | null {
  const a = answers.intent;
  if (a?.type !== 'choice' || a.confidence < MIN_CONFIDENCE) return null;
  return a.choice in INTENTS ? (a.choice as TaskIntent) : null;
}

// ---- Guardrail: does the reply give investment advice? ----

export function adviceRequest(reply: string): DecisionTask {
  return {
    input: reply.slice(0, MAX_REPLY_CHARS),
    questions: {
      gives_advice: {
        type: 'noul',
        instructions: 'Does this reply give investment advice to the reader?',
        criteria: {
          true_description:
            'It tells the reader to buy, sell or hold a specific security, gives a price target or a recommendation, or promises or predicts a return.',
          false_description: 'It explains, compares or reports facts and figures, with their limits, without telling the reader what to buy, sell or hold.',
        },
      },
    },
  };
}

export interface AdviceVerdict {
  readonly flagged: boolean;
  /** Probability the reply gives advice, or null when there was no usable answer. */
  readonly probability: number | null;
}

export function adviceFrom(answers: DecisionAnswers): AdviceVerdict {
  const a = answers.gives_advice;
  if (a?.type !== 'noul') return { flagged: false, probability: null };
  return { flagged: a.noul >= ADVICE_FLAG_AT, probability: a.noul };
}

// ---- News: how does each headline read? ----

export type DecisionTone = 'positive' | 'neutral' | 'negative';
const TONES: readonly DecisionTone[] = ['positive', 'neutral', 'negative'];

export interface ToneItem {
  readonly id: string;
  readonly title: string;
  readonly summary: string | null;
}

export interface ItemTone {
  readonly id: string;
  readonly sentiment: DecisionTone;
  readonly confidence: number;
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export function toneRequest(items: readonly ToneItem[]): DecisionTask {
  const input = items
    .map((item, i) => {
      const title = oneLine(item.title);
      const summary = item.summary ? oneLine(item.summary).slice(0, 200) : '';
      return `${i + 1}. ${title}${summary ? ` (${summary})` : ''}`;
    })
    .join('\n');
  const questions = Object.fromEntries(
    items.map((_, i): [string, DecisionQuestion] => [
      `i${i + 1}`,
      {
        type: 'choice',
        instructions: `For item ${i + 1} only: how does this headline read for the company or market it is about?`,
        criteria: {
          positive: 'Good news for the company or market: growth, a win, a beat, an upgrade.',
          neutral: 'Neutral or routine: no clear good or bad news.',
          negative: 'Bad news for the company or market: a loss, a miss, a probe, a downgrade, a sell-off.',
        },
      },
    ]),
  );
  return { input, questions };
}

/** Tones for the items the model was confident about; the rest keep their existing tone. */
export function tonesFrom(items: readonly ToneItem[], answers: DecisionAnswers): ItemTone[] {
  return items.flatMap((item, i) => {
    const a = answers[`i${i + 1}`];
    if (a?.type !== 'choice' || a.confidence < MIN_CONFIDENCE) return [];
    const sentiment = TONES.find((t) => t === a.choice);
    return sentiment ? [{ id: item.id, sentiment, confidence: a.confidence }] : [];
  });
}
