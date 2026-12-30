import { NextResponse } from 'next/server';
import { getScreenerFacets } from '@/lib/dashboard/screener';
import { screenerFiltersSchema } from '@/lib/dashboard/screenerSchema';

// Public, read-only. `?sector=` narrows `industries` to that sector so the
// Screener's industry dropdown only offers industries that exist inside it.
// `?board=mainboard|sme|all` counts one listing board (default: main board).
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const sector = params.get('sector')?.trim().slice(0, 128);
  const board = screenerFiltersSchema.shape.board.safeParse(params.get('board') ?? undefined);
  const facets = await getScreenerFacets(sector || undefined, board.success ? board.data : undefined);
  if (facets.unavailable) {
    return NextResponse.json(
      { error: 'data_unavailable', message: 'The screener data is not available right now. Try again in a moment.' },
      { status: 502 }
    );
  }
  return NextResponse.json(facets, {
    headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
  });
}
