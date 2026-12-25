import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withRateLimit } from '@/lib/rateLimit';
import { getCurrentUserId } from '@/lib/currentUserId';
import { addHolding, listHoldings, updateHolding } from '@/lib/holdings';
import { holdingPriceSchema, holdingQuantitySchema, holdingSymbolSchema } from '@/lib/holdingsSchema';
import { createGuardrailAlertsForHolding } from '@/lib/alerts/guardrails';
import { resyncUserHoldings } from '@/lib/rag/userSync';
import { autoSpawnForHolding } from '@/lib/analysts/spawn';
import { logEvent } from '@/lib/system/eventLog';
import { mergeBySymbol } from '@/lib/portfolio-import/merge';

// ADR 0022, part D: the route that writes a Mitra-proposed or imported portfolio change. It is reached only by an
// explicit "Add N holdings" click in ImportPreviewCard; there is no AI involvement here at all, and the model is never
// given a holdings-write tool. The holding to change is found by SYMBOL on the server, never by the client's id, so a
// stale or tampered id cannot overwrite another stock and a retry cannot create a duplicate. A new holding gets the same
// side effects as one added by hand (guardrail alerts, RAG resync, an analyst).
export const dynamic = 'force-dynamic';

const changeSchema = z.object({
  matchedSymbol: holdingSymbolSchema,
  action: z.enum(['create', 'update']),
  existingHoldingId: z.string().nullable(),
  after: z.object({ quantity: holdingQuantitySchema, avgPrice: holdingPriceSchema }),
});

const bodySchema = z.object({
  changes: z.array(changeSchema).min(1).max(100),
});

const fail = (error: string, status: number, data: unknown = null) => NextResponse.json({ success: false, data, error }, { status });

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function handlePOST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Invalid request.', 422);

  // symbol -> holding id.
  const held = new Map((await listHoldings(userId)).map((h) => [h.symbol, h.id]));
  let succeeded = 0;
  const failedSymbols: string[] = [];
  const created: string[] = [];

  // Two rows can resolve to one symbol after the user picks a company for an unclear one.
  const changes = mergeBySymbol(parsed.data.changes, (c) => c.matchedSymbol, (c) => c.after, (c, after) => ({ ...c, after }));

  for (const change of changes) {
    const symbol = change.matchedSymbol;
    try {
      const existingId = held.get(symbol);
      if (existingId) {
        const updated = await updateHolding(userId, existingId, change.after);
        if (!updated) throw new Error('holding no longer exists');
      } else {
        // Same default-guardrail treatment as adding one by hand (src/lib/alerts/guardrails.ts); the journal snapshot waits for those alerts.
        await addHolding(userId, { symbol, ...change.after }, {
          beforeSnapshot: (s) => createGuardrailAlertsForHolding(userId, s),
        });
        created.push(symbol);
      }
      succeeded++;
    } catch (error) {
      failedSymbols.push(symbol);
      await logEvent({ level: 'error', source: 'portfolio-import', message: `Could not save ${symbol}: ${errorText(error)}`, meta: { symbol } });
    }
  }

  if (succeeded > 0) {
    void resyncUserHoldings(userId);
    for (const symbol of created) void autoSpawnForHolding(userId, symbol);
  }

  const data = { succeeded, failedSymbols };
  if (succeeded === 0) return fail('None of the holdings could be saved. Try again in a moment.', 500, data);
  return NextResponse.json({ success: true, data, error: null });
}

export const POST = withRateLimit(handlePOST);
