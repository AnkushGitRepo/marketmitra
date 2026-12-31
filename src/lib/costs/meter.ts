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

interface StreamPart {
  readonly type: string;
  readonly usage?: Usage;
}

/** The same parts, with the call recorded once however the stream ends. A stream that fails or is stopped has no finish
 * part and so no token figures, but the call was still made (#733). */
function countedStream<T extends StreamPart>(source: ReadableStream<T>, owner: string): ReadableStream<T> {
  const reader = source.getReader();
  let recorded = false;
  const recordOnce = async (usage?: Usage): Promise<void> => {
    if (recorded) return;
    recorded = true;
    await record(owner, usage);
  };
  return new ReadableStream<T>({
    async pull(controller) {
      let next: ReadableStreamReadResult<T>;
      try {
        next = await reader.read();
      } catch (err) {
        await recordOnce();
        controller.error(err);
        return;
      }
      if (next.done) {
        await recordOnce();
        controller.close();
        return;
      }
      if (next.value.type === 'finish') await recordOnce(next.value.usage);
      controller.enqueue(next.value);
    },
    async cancel(reason) {
      await recordOnce();
      await reader.cancel(reason);
    },
  });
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
      return { ...result, stream: countedStream(result.stream, owner) };
    },
  };
}

export function meteredModel(model: LanguageModel, owner: string): LanguageModel {
  return wrapLanguageModel({ model: model as Parameters<typeof wrapLanguageModel>[0]['model'], middleware: usageMiddleware(owner) });
}
