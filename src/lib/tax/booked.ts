// Gains the user says they have already booked in a financial year (#421). Pure: no database here.

import { z } from 'zod';

export const MAX_BOOKED = 1_000_000_000_000;

const AMOUNT = z.number().finite().min(-MAX_BOOKED).max(MAX_BOOKED);

/** A loss is negative. */
export const bookedInputSchema = z.object({ bookedShort: AMOUNT, bookedLong: AMOUNT });

export interface BookedGains {
  readonly short: number;
  readonly long: number;
}

/** What a report should use: a figure given now wins (zero included), then the saved one, then zero. */
export function resolveBooked(saved: BookedGains | null, given: Partial<BookedGains> = {}): BookedGains {
  return { short: given.short ?? saved?.short ?? 0, long: given.long ?? saved?.long ?? 0 };
}
