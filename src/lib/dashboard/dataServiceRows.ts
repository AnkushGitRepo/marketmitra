// Runtime checks for the data-service lists the dashboard reads. Only the fields whose absence or wrong type would
// crash or mislead a card are checked; everything else passes through, so a new service field needs no change here.

import { z } from 'zod';

export const indexRow = z.looseObject({
  name: z.string(),
  value: z.string(),
  change: z.string(),
  change_pct: z.string(),
  spark: z.array(z.number()),
});

export const quoteRow = z.looseObject({
  symbol: z.string(),
  price: z.string().nullable(),
});

const optionalFigure = z.number().nullable().optional().catch(null);

export const ipoRow = z.looseObject({
  slug: z.string(),
  gmp: optionalFigure,
  gmp_pct: optionalFigure,
});

/** The readable rows of a list, or null when the body is not a list or none of its rows can be read: that is a fault
 * in the service, not an empty answer. */
export function readRows<T>(body: unknown, row: z.ZodType): T[] | null {
  if (!Array.isArray(body)) return null;
  const rows = body.flatMap((item) => {
    const parsed = row.safeParse(item);
    return parsed.success ? [parsed.data as T] : [];
  });
  return body.length > 0 && rows.length === 0 ? null : rows;
}
