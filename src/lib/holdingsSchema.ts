// The shape of a holding on its way in, shared by every route that writes one (add, edit, import confirm), so the rules
// cannot drift: a real ticker, a finite positive quantity and price small enough that value and cost sums cannot overflow.

import { z } from 'zod';

/** The most holdings one user may keep. Every page and every Mitra answer reads the whole list. */
export const MAX_HOLDINGS = 500;

const MAX_AMOUNT = 1e12;

/** Same ticker rule as a holding Mitra proposes (`holdingProposal.ts`): letters, digits and & . - up to 20 characters. */
export const holdingSymbolSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9&.-]{1,20}$/, 'Use the exchange ticker, for example TCS or M&M');

export const holdingQuantitySchema = z.number().finite().positive().max(MAX_AMOUNT);

export const holdingPriceSchema = z.number().finite().positive().max(MAX_AMOUNT);
