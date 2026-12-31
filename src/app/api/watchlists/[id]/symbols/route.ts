import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { isPriceableSymbol } from '@/lib/alerts/symbolCheck';
import { addSymbol } from '@/lib/wishlists/userWishlists';

// A listed symbol or a tracked index name ("NIFTY 50"): nothing that could change a URL path.
const addSchema = z.object({
  symbol: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9&._ -]{1,30}$/, 'Not a valid symbol'),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });

  const { id } = await params;
  const parsed = addSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 422 });
  }

  if (!(await isPriceableSymbol(parsed.data.symbol.toUpperCase()))) {
    return NextResponse.json({ success: false, data: null, error: 'That symbol could not be found.' }, { status: 404 });
  }

  const wishlist = await addSymbol(userId, id, parsed.data.symbol);
  if (!wishlist) {
    return NextResponse.json(
      { success: false, error: 'Watchlist not found, or it already has 50 symbols' },
      { status: 409 }
    );
  }

  return NextResponse.json({ success: true, data: wishlist });
}
