// Wraps a model so every call is counted, and an operator-paid call is checked first (#577, ADR 0106).

import { wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware } from 'ai';
import { claimOperatorAiCall } from './gate';
import { addUsage, OPERATOR } from './ledger';

export class SpendBlockedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'SpendBlockedError';
  }
}

interface Usage {
  inputTokens?: { total?: number };
  outputTokens?: { total?: number };
}

/** An operator call is already counted when it is claimed, so only its tokens are added afterwards. Never throws. */
async function record(owner: string, usage: Usage | undefined): Promise<void> {
  try {
    await addUsage(owner, 'aiCall', {
      calls: owner === OPERATOR ? 0 : 1,
      inputTokens: usage?.inputTokens?.total ?? 0,
      outputTokens: usage?.outputTokens?.total ?? 0,
    });
  } catch (err) {
    console.error('[costs] could not record AI usage', err);
  }
}

async function admit(owner: string): Promise<void> {
  if (owner !== OPERATOR) return;
  const gate = await claimOperatorAiCall();
  if (!gate.ok) throw new SpendBlockedError(gate.reason);
}

export function usageMiddleware(owner: string): LanguageModelMiddleware {
  return {
    specificationVersion: 'v4',
    wrapGenerate: async ({ doGenerate }) => {
      await admit(owner);
      const result = await doGenerate();
      await record(owner, result.usage);
      return result;
    },
    wrapStream: async ({ doStream }) => {
      await admit(owner);
      const result = await doStream();
      const counted = result.stream.pipeThrough(
        new TransformStream({
          async transform(part, controller) {
            if (part.type === 'finish') await record(owner, part.usage);
            controller.enqueue(part);
          },
        })
      );
      return { ...result, stream: counted };
    },
  };
}

export function meteredModel(model: LanguageModel, owner: string): LanguageModel {
  return wrapLanguageModel({ model: model as Parameters<typeof wrapLanguageModel>[0]['model'], middleware: usageMiddleware(owner) });
}
