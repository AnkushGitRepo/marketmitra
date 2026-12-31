import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { validationMessage } from '@/lib/validation/message';
import { isReservedName } from '@/lib/wishlists/view';
import { createWishlist, listWishlists, MAX_NAME } from '@/lib/wishlists/userWishlists';

const createSchema = z.object({
  name: z.string().trim().min(1).max(MAX_NAME).refine((n) => !isReservedName(n), 'Holdings is reserved for the list that follows your portfolio'),
});

export async function GET() {
  const userId = await getCurrentUserId({ allowPat: true });
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  return NextResponse.json({ success: true, data: await listWishlists(userId) });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });

  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: validationMessage(parsed.error) }, { status: 422 });
  }

  const wishlist = await createWishlist(userId, parsed.data.name);
  if (!wishlist) {
    return NextResponse.json(
      { success: false, error: 'Watchlist limit reached (20). Delete one first.' },
      { status: 409 }
    );
  }

  return NextResponse.json({ success: true, data: wishlist }, { status: 201 });
}
