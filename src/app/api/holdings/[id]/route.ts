import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { deleteHolding, updateHolding } from '@/lib/holdings';
import { holdingPriceSchema, holdingQuantitySchema } from '@/lib/holdingsSchema';
import { resyncUserHoldings } from '@/lib/rag/userSync';
import { MAX_REASON } from '@/lib/tradeJournal/snapshot';

const updateHoldingSchema = z.object({
  quantity: holdingQuantitySchema,
  avgPrice: holdingPriceSchema,
  reason: z.string().trim().max(MAX_REASON).optional(),
  salePrice: z.number().positive().finite().optional(),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  }

  const { id } = await params;
  const body = await request.json().catch(() => null);
  const parsed = updateHoldingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Check the holding and try again' }, { status: 422 });
  }

  const { reason, salePrice, ...input } = parsed.data;
  const holding = await updateHolding(userId, id, input, { reason, salePrice });
  if (!holding) {
    return NextResponse.json({ success: false, error: 'Holding not found' }, { status: 404 });
  }
  void resyncUserHoldings(userId);
  return NextResponse.json({ success: true, data: holding });
}

const deleteBodySchema = z.object({
  reason: z.string().trim().max(MAX_REASON).optional(),
  salePrice: z.number().positive().finite().optional(),
});

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  }

  const { id } = await params;
  // The body is optional: a plain DELETE (no body) still works. A reason and price are what the user gave when they
  // sold. A bad one is refused rather than dropped, since the holding cannot be removed a second time to add it.
  const body = deleteBodySchema.safeParse(await request.json().catch(() => ({})));
  if (!body.success) {
    return NextResponse.json({ success: false, error: body.error.message }, { status: 422 });
  }
  const deleted = await deleteHolding(userId, id, body.data);
  if (!deleted) {
    return NextResponse.json({ success: false, error: 'Holding not found' }, { status: 404 });
  }
  void resyncUserHoldings(userId);
  return NextResponse.json({ success: true, data: null });
}
