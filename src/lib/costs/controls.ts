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
  // A document written field by field (see updateControls) may lack whole groups; those take their defaults.
  const group = (value: unknown): object => (value && typeof value === 'object' ? value : {});
  const filled = doc
    ? { stopped: { ...DEFAULT_CONTROLS.stopped, ...group(doc.stopped) }, limits: { ...DEFAULT_CONTROLS.limits, ...group(doc.limits) }, rates: { ...DEFAULT_CONTROLS.rates, ...group(doc.rates) } }
    : DEFAULT_CONTROLS;
  const parsed = controlsSchema.safeParse(filled);
  if (doc && !parsed.success) throw new Error('The stored cost controls are not readable.');
  return parsed.success ? parsed.data : DEFAULT_CONTROLS;
}

export async function updateControls(patch: ControlsPatch): Promise<Controls> {
  // Only the patched fields are written, as dotted paths: two operators saving at once cannot undo each other's switch,
  // and a stored document that no longer parses can still be repaired from the console (#730).
  const set: Record<string, unknown> = { updatedAt: new Date() };
  for (const [group, fields] of Object.entries(patch)) {
    for (const [name, value] of Object.entries(fields ?? {})) set[`${group}.${name}`] = value;
  }
  await (await collection()).updateOne({ _id: 'controls' }, { $set: set }, { upsert: true });
  // A stored document that still does not parse after the repair falls back to the defaults plus this patch.
  return getControls().catch(() => mergeControls(DEFAULT_CONTROLS, patch));
}
