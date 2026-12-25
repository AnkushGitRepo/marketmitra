import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { MAX_BOOKED, bookedInputSchema } from '@/lib/tax/booked';
import { saveBooked } from '@/lib/tax/bookedStore';
import { financialYear } from '@/lib/tax/india';
import { buildTaxReport } from '@/lib/tax/report';

export const dynamic = 'force-dynamic';

// Gains already booked this financial year; a loss is negative. Absent means "use the saved figure".
const AMOUNT = z.coerce.number().finite().min(-MAX_BOOKED).max(MAX_BOOKED).optional();
const querySchema = z.object({ bookedShort: AMOUNT, bookedLong: AMOUNT });

export async function GET(request: Request) {
  const userId = await getCurrentUserId({ allowPat: true });
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const parsed = querySchema.safeParse({
    ...(params.has('bookedShort') ? { bookedShort: params.get('bookedShort') } : {}),
    ...(params.has('bookedLong') ? { bookedLong: params.get('bookedLong') } : {}),
  });
  if (!parsed.success) return NextResponse.json({ success: false, data: null, error: 'bookedShort and bookedLong must be numbers' }, { status: 422 });
  try {
    const report = await buildTaxReport(userId, new Date(), { short: parsed.data.bookedShort, long: parsed.data.bookedLong });
    return NextResponse.json({ success: true, data: report, error: null });
  } catch (err) {
    console.error('[tax] report failed', err);
    return NextResponse.json({ success: false, data: null, error: 'Could not build your tax view.' }, { status: 500 });
  }
}

/** Saves the booked gains for the current financial year. */
export async function PUT(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });
  const parsed = bookedInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, data: null, error: 'bookedShort and bookedLong must both be numbers' }, { status: 422 });
  try {
    const { label } = financialYear(new Date());
    const booked = { short: parsed.data.bookedShort, long: parsed.data.bookedLong };
    await saveBooked(userId, label, booked);
    return NextResponse.json({ success: true, data: { financialYear: label, booked }, error: null });
  } catch (err) {
    console.error('[tax] saving booked gains failed', err);
    return NextResponse.json({ success: false, data: null, error: 'Could not save your booked gains.' }, { status: 500 });
  }
}
