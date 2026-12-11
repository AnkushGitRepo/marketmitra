import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { listHoldings } from '@/lib/holdings';
import { saveLots } from '@/lib/tax/lotStore';
import { checkLots, lotsSchema } from '@/lib/tax/lots';

const fail = (error: string, status: number) => NextResponse.json({ success: false, data: null, error }, { status });
const figure = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 4 });

/** Replaces a holding's purchase lots. They must add up to the holding; an empty list goes back to one lot. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);
  const parsed = lotsSchema(new Date()).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Invalid lots', 422);
  const { lots } = parsed.data;
  const { id } = await params;
  try {
    const holding = (await listHoldings(userId)).find((h) => h.id === id);
    if (!holding) return fail('Holding not found', 404);
    const status = checkLots(holding, lots);
    if (status === 'quantity_mismatch') {
      return fail(`Your lots add up to ${figure(lots.reduce((s, l) => s + l.quantity, 0))} shares, but you hold ${figure(holding.quantity)}.`, 422);
    }
    if (status === 'cost_mismatch') {
      const cost = lots.reduce((s, l) => s + l.quantity * l.price, 0);
      return fail(`These lots average ₹${figure(cost / holding.quantity)} a share, but the holding says ₹${figure(holding.avgPrice)}. Correct the prices, or the average on the holding.`, 422);
    }
    await saveLots(userId, id, lots);
    return NextResponse.json({ success: true, data: { holdingId: id, lots: lots.length }, error: null });
  } catch (err) {
    console.error('[tax] saving lots failed', err);
    return fail('Could not save these lots.', 500);
  }
}
