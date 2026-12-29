import { NextResponse } from 'next/server';
import { getMarketOverview } from '@/lib/markets/marketOverview';

export const dynamic = 'force-dynamic';

/** Public, read-only: NIFTY 50 breadth and NSE sectoral index moves. Fields are null / empty when the data source is down. */
export async function GET() {
  const data = await getMarketOverview();
  // An empty answer must not be held by the CDN after the source recovers.
  const empty = data.breadth === null && data.sectors.length === 0;
  return NextResponse.json(
    { success: true, data },
    { headers: { 'Cache-Control': empty ? 'no-store' : 'public, s-maxage=60, stale-while-revalidate=120' } }
  );
}
