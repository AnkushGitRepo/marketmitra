// Kill switches, daily limits and token rates for operator-paid spend (#577, ADR 0106). Stored in MongoDB so a change takes effect
// without a redeploy. A switch is read where the money is spent, never cached in process memory.

import { z } from 'zod';

export const SWITCHES = ['operatorAi', 'emails', 'scheduledJobs'] as const;
export type SwitchName = (typeof SWITCHES)[number];

const limit = z.number().int().min(0).max(1_000_000).nullable();
const rate = z.number().min(0).max(1_000_000).nullable();

export const controlsSchema = z.object({
  /** True means stopped. */
  stopped: z.object({ operatorAi: z.boolean(), emails: z.boolean(), scheduledJobs: z.boolean() }),
  /** Per UTC day; null is no limit. */
  limits: z.object({ operatorAiCalls: limit, emails: limit }),
  /** Rupees per million tokens, typed in by the operator from the provider's price page; null shows no estimate. */
  rates: z.object({ inputPerMillion: rate, outputPerMillion: rate }),
});
export type Controls = z.infer<typeof controlsSchema>;

export const controlsPatchSchema = z
  .object({
    stopped: controlsSchema.shape.stopped.partial(),
    limits: controlsSchema.shape.limits.partial(),
    rates: controlsSchema.shape.rates.partial(),
  })
  .partial()
  .strict();
export type ControlsPatch = z.infer<typeof controlsPatchSchema>;

export const DEFAULT_CONTROLS: Controls = {
  stopped: { operatorAi: false, emails: false, scheduledJobs: false },
  limits: { operatorAiCalls: null, emails: null },
  rates: { inputPerMillion: null, outputPerMillion: null },
};

export function mergeControls(current: Controls, patch: ControlsPatch): Controls {
  return {
    stopped: { ...current.stopped, ...patch.stopped },
    limits: { ...current.limits, ...patch.limits },
    rates: { ...current.rates, ...patch.rates },
  };
}

interface ControlsDoc extends Controls {
  _id: 'controls';
  updatedAt: Date;
}

// Imported on use: the module throws without MONGODB_URI, and model building must not depend on it.
const db = async () => (await import('@/lib/mongodb')).getDb();
const collection = async () => (await db()).collection<ControlsDoc>('costControls');

export async function getControls(): Promise<Controls> {
  const doc = await (await collection()).findOne({ _id: 'controls' });
  const parsed = controlsSchema.safeParse(doc);
  if (doc && !parsed.success) throw new Error('The stored cost controls are not readable.');
  return parsed.success ? parsed.data : DEFAULT_CONTROLS;
}

export async function updateControls(patch: ControlsPatch): Promise<Controls> {
  const next = mergeControls(await getControls(), patch);
  await (await collection()).updateOne({ _id: 'controls' }, { $set: { ...next, updatedAt: new Date() } }, { upsert: true });
  return next;
}
