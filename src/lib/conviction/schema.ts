// Conviction board input rules (#411). A conviction entry hangs off a stock the user is watching: how sure they
// are, the price they would act at, and the note that holds the reasoning.

import { z } from 'zod';

export const CONVICTION_TAGS = ['high', 'tracking', 'wait'] as const;
export type ConvictionTag = (typeof CONVICTION_TAGS)[number];

export const TARGET_DIRECTIONS = ['at_or_below', 'at_or_above'] as const;
export type TargetDirection = (typeof TARGET_DIRECTIONS)[number];

/** What an entry is about. Absent means a stock: entries saved before funds could be added have none. */
export const ENTRY_KINDS = ['stock', 'fund', 'ipo'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export const MAX_WAIT_FOR = 60;
export const MAX_ENTRIES_PER_USER = 200;

/** A stock symbol or scheme code is at most this long; an IPO slug (the data service allows 160) is longer. */
export const MAX_SYMBOL = 30;
export const MAX_IPO_SLUG = 160;
const IPO_SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** Fields a user can set. `null` clears an optional field; an omitted field is left as it is on update. */
export const convictionInputSchema = z
  .object({
    kind: z.enum(ENTRY_KINDS).optional(),
    /** NSE symbol, the scheme code for a fund, or the IPO's slug. */
    symbol: z.string().trim().min(1).max(MAX_IPO_SLUG),
    tag: z.enum(CONVICTION_TAGS).optional(),
    waitFor: z.string().trim().max(MAX_WAIT_FOR).nullable().optional(),
    targetPrice: z.number().positive().finite().nullable().optional(),
    targetDirection: z.enum(TARGET_DIRECTIONS).optional(),
    /** Alert when the P/E is at or below this (ADR 0093). */
    maxPe: z.number().positive().max(1000).nullable().optional(),
    noteId: z.string().trim().min(1).max(40).nullable().optional(),
  })
  .refine((v) => v.tag === 'wait' || !v.waitFor, {
    message: 'waitFor only applies to the "wait" tag',
    path: ['waitFor'],
  })
  .refine((v) => v.kind !== 'fund' || /^[1-9]\d{0,9}$/.test(v.symbol), { message: 'A fund is named by its scheme code', path: ['symbol'] })
  .refine((v) => v.kind !== 'fund' || v.maxPe == null, { message: 'A fund has no P/E level', path: ['maxPe'] })
  .refine((v) => (v.kind ?? 'stock') !== 'stock' || /^[A-Za-z0-9&._ -]+$/.test(v.symbol), { message: 'Not a valid symbol', path: ['symbol'] })
  .refine((v) => v.kind === 'ipo' || v.symbol.length <= MAX_SYMBOL, { message: `A symbol is at most ${MAX_SYMBOL} characters`, path: ['symbol'] })
  .refine((v) => v.kind !== 'ipo' || IPO_SLUG.test(v.symbol.toLowerCase()), { message: 'An IPO is named by its slug', path: ['symbol'] })
  .refine((v) => v.kind !== 'ipo' || (v.targetPrice == null && v.maxPe == null), {
    message: 'An IPO has no price target or P/E level',
    path: ['targetPrice'],
  })
  // A slug is lower case and an exchange symbol upper case; the alert and the lookups match them exactly.
  .transform((v) => ({ ...v, symbol: v.kind === 'ipo' ? v.symbol.toLowerCase() : v.symbol.toUpperCase() }));

export type ConvictionInput = z.infer<typeof convictionInputSchema>;
