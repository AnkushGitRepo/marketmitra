import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withRateLimit } from '@/lib/rateLimit';
import { getCurrentUserId } from '@/lib/currentUserId';
import { listHoldings } from '@/lib/holdings';
import { changeHolding, createHolding, scheduleHoldingsResync } from '@/lib/holdingCommands';
import { DuplicateHoldingError } from '@/lib/holdingErrors';
import { holdingPriceSchema, holdingQuantitySchema, holdingSymbolSchema } from '@/lib/holdingsSchema';
import { logEvent } from '@/lib/system/eventLog';
import { mergeBySymbol } from '@/lib/portfolio-import/merge';
import { MAX_IMPORT_ROWS } from '@/lib/portfolio-import/types';

// ADR 0022, part D: the route that writes a Mitra-proposed or imported portfolio change. It is reached only by an
// explicit "Add N holdings" click in ImportPreviewCard; there is no AI involvement here at all, and the model is never
// given a holdings-write tool. The holding to change is found by SYMBOL on the server, never by the client's id, so a
// stale or tampered id cannot overwrite another stock and a retry cannot create a duplicate. Side effects are those of a
// change made by hand (src/lib/holdingCommands.ts), with one RAG resync for the whole batch.
export const dynamic = 'force-dynamic';

const changeSchema = z.object({
  matchedSymbol: holdingSymbolSchema,
  action: z.enum(['create', 'update']),
  existingHoldingId: z.string().nullable(),
  after: z.object({ quantity: holdingQuantitySchema, avgPrice: holdingPriceSchema }),
});

const bodySchema = z.object({
  changes: z.array(changeSchema).min(1).max(MAX_IMPORT_ROWS),
});

const fail = (error: string, status: number, data: unknown = null) => NextResponse.json({ success: false, data, error }, { status });

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Creates the holding. If another request added it meanwhile (#677), answers its id so it is updated instead. */
async function createUnlessHeld(userId: string, symbol: string, after: { quantity: number; avgPrice: number }): Promise<string | null> {
  try {
    await createHolding(userId, { symbol, ...after }, { resync: false });
    return null;
  } catch (error) {
    if (!(error instanceof DuplicateHoldingError)) throw error;
    const added = (await listHoldings(userId)).find((h) => h.symbol === symbol);
    if (!added) throw error;
    return added.id;
  }
}

async function handlePOST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Invalid request.', 422);

  // symbol -> holding id.
  const held = new Map((await listHoldings(userId)).map((h) => [h.symbol, h.id]));
  let succeeded = 0;
  const failedSymbols: string[] = [];
  const lotsStaleSymbols: string[] = [];

  // Two rows can resolve to one symbol after the user picks a company for an unclear one.
  const changes = mergeBySymbol(parsed.data.changes, (c) => c.matchedSymbol, (c) => c.after, (c, after) => ({ ...c, after }));

  for (const change of changes) {
    const symbol = change.matchedSymbol;
    try {
      const existingId = held.get(symbol) ?? (await createUnlessHeld(userId, symbol, change.after));
      if (existingId) {
        const updated = await changeHolding(userId, existingId, change.after, { resync: false });
        if (!updated) throw new Error('holding no longer exists');
        if (updated.lotsStale) lotsStaleSymbols.push(symbol);
      }
      succeeded++;
    } catch (error) {
      failedSymbols.push(symbol);
      await logEvent({ level: 'error', source: 'portfolio-import', message: `Could not save ${symbol}: ${errorText(error)}`, meta: { symbol } });
    }
  }

  if (succeeded > 0) scheduleHoldingsResync(userId);

  const data = { succeeded, failedSymbols, lotsStaleSymbols };
  if (succeeded === 0) return fail('None of the holdings could be saved. Try again in a moment.', 500, data);
  return NextResponse.json({ success: true, data, error: null });
}

export const POST = withRateLimit(handlePOST);
