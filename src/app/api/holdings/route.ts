import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { addHolding, listHoldings } from '@/lib/holdings';
import { MAX_HOLDINGS, holdingPriceSchema, holdingQuantitySchema, holdingSymbolSchema } from '@/lib/holdingsSchema';
import { MAX_REASON } from '@/lib/tradeJournal/snapshot';
import { resyncUserHoldings } from '@/lib/rag/userSync';
import { createGuardrailAlertsForHolding } from '@/lib/alerts/guardrails';
import { autoSpawnForHolding } from '@/lib/analysts/spawn';

const createHoldingSchema = z.object({
  symbol: holdingSymbolSchema,
  quantity: holdingQuantitySchema,
  avgPrice: holdingPriceSchema,
  reason: z.string().trim().max(MAX_REASON).optional(),
});

export async function GET() {
  const userId = await getCurrentUserId({ allowPat: true });
  if (!userId) {
    return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  }

  const holdings = await listHoldings(userId);
  return NextResponse.json({ success: true, data: holdings });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createHoldingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Check the holding and try again' }, { status: 422 });
  }

  const held = await listHoldings(userId);
  // One holding per symbol (#677). Two requests at the same moment can still both pass; only a unique index stops that.
  if (held.some((h) => h.symbol === parsed.data.symbol)) {
    return NextResponse.json(
      { success: false, error: `You already hold ${parsed.data.symbol}. Edit that holding to change its quantity or price.` },
      { status: 409 }
    );
  }
  if (held.length >= MAX_HOLDINGS) {
    return NextResponse.json(
      { success: false, error: `You can keep up to ${MAX_HOLDINGS} holdings. Remove one you no longer hold first.` },
      { status: 409 }
    );
  }

  const { reason, ...input } = parsed.data;
  // The default guardrail alerts are created fire-and-forget (the holding is already saved, and a guardrail hiccup
  // must not turn into a failed add; see src/lib/alerts/guardrails.ts). The journal snapshot waits for them.
  const holding = await addHolding(userId, input, { reason, beforeSnapshot: (symbol) => createGuardrailAlertsForHolding(userId, symbol) });
  void resyncUserHoldings(userId);
  // Analyst Desk (ADR 0058): a new holding gets its own analyst; the cron builds the dossier.
  void autoSpawnForHolding(userId, holding.symbol);
  return NextResponse.json({ success: true, data: holding }, { status: 201 });
}
