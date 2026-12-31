import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { validationMessage } from '@/lib/validation/message';
import { isReservedName } from '@/lib/wishlists/view';
import { deleteWishlist, MAX_NAME, renameWishlist } from '@/lib/wishlists/userWishlists';

const renameSchema = z.object({
  name: z.string().trim().min(1).max(MAX_NAME).refine((n) => !isReservedName(n), 'Holdings is reserved for the list that follows your portfolio'),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });

  const { id } = await params;
  const parsed = renameSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: validationMessage(parsed.error) }, { status: 422 });
  }

  const wishlist = await renameWishlist(userId, id, parsed.data.name);
  if (!wishlist) return NextResponse.json({ success: false, error: 'Watchlist not found' }, { status: 404 });

  return NextResponse.json({ success: true, data: wishlist });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });

  const { id } = await params;
  const ok = await deleteWishlist(userId, id);
  if (!ok) return NextResponse.json({ success: false, error: 'Watchlist not found' }, { status: 404 });

  return NextResponse.json({ success: true, data: { id } });
}
