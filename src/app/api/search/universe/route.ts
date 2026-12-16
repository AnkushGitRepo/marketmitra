import { NextResponse } from 'next/server';
import { getJson } from '@/lib/dashboard/fundamentalsApi';
import type { Universe } from '@/lib/search/rank';

// The whole search list (#597), so the browser can rank as the user types. Public, like /api/search, and cached at the
// edge: it changes about once a day.
const ONE_HOUR = 3600;

export async function GET() {
  const universe = await getJson<Universe>('/search/universe', ONE_HOUR);
  if (!universe) {
    return NextResponse.json({ error: 'The search list is unavailable.' }, { status: 503 });
  }
  return NextResponse.json(universe, { headers: { 'Cache-Control': `public, max-age=${ONE_HOUR}, s-maxage=${ONE_HOUR}, stale-while-revalidate=86400` } });
}
