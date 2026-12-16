// Saved what-if scenarios (#421): the legs the user typed, never the results. Pure: no database, no React.

import { z } from 'zod';
import type { WhatIfLeg } from './rebalance';

export const MAX_LEGS = 6;
export const MAX_SCENARIOS = 10;
export const MAX_SCENARIO_NAME = 40;

const SYMBOL = z.string().trim().min(1).max(120).transform((s) => s.toUpperCase());
const FIGURE = z.number().positive().finite().max(1_000_000_000_000);

const legSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('add'), symbol: SYMBOL, amount: FIGURE, sector: z.string().trim().max(60).nullable().optional(), fromCash: z.boolean().optional() }),
  z.object({ kind: z.literal('trim'), symbol: SYMBOL, shares: FIGURE }),
]);

export const legsSchema = z.array(legSchema).min(1).max(MAX_LEGS);

export const simulateInputSchema = z.object({ legs: legsSchema });

export const scenarioInputSchema = z.object({
  name: z.string().trim().min(1).max(MAX_SCENARIO_NAME),
  legs: legsSchema,
});

export type ScenarioInput = z.infer<typeof scenarioInputSchema>;

export interface Scenario {
  readonly id: string;
  readonly name: string;
  readonly legs: readonly WhatIfLeg[];
}

/** One editable row of the sandbox form. */
export interface LegDraft {
  readonly id: number;
  readonly kind: 'add' | 'trim';
  readonly symbol: string;
  readonly value: string;
  readonly sector: string;
  readonly fromCash: boolean;
}

/** Null while the row is half filled. */
export function draftToLeg(d: LegDraft): WhatIfLeg | null {
  const symbol = d.symbol.trim();
  const n = Number(d.value.replace(/,/g, ''));
  if (!symbol || !(n > 0)) return null;
  return d.kind === 'add'
    ? { kind: 'add', symbol, amount: n, sector: d.sector || null, fromCash: d.fromCash }
    : { kind: 'trim', symbol, shares: n };
}

export function legToDraft(leg: WhatIfLeg, id: number): LegDraft {
  return leg.kind === 'add'
    ? { id, kind: 'add', symbol: leg.symbol, value: String(leg.amount), sector: leg.sector ?? '', fromCash: leg.fromCash ?? false }
    : { id, kind: 'trim', symbol: leg.symbol, value: String(leg.shares), sector: '', fromCash: false };
}
