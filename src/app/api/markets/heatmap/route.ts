import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { getHeatmap } from '@/lib/heatmap/getHeatmap';
import { UNIVERSES } from '@/lib/heatmap/types';
import { listHoldings } from '@/lib/holdings';

export const dynamic = 'force-dynamic';

const universeSchema = z.enum(UNIVERSES);

const fail = (error: string, status: number) => NextResponse.json({ success: false, data: null, error }, { status });

const cacheControl = (universe: string, partial: boolean): string => (universe === 'holdings' ? 'private, no-store' : partial ? 'no-store' : 'public, s-maxage=300');

/** Nifty 50 is public; `universe=holdings` is the caller's own and needs a session (access tokens are not accepted). */
export async function GET(request: Request) {
  const parsed = universeSchema.safeParse(new URL(request.url).searchParams.get('universe') ?? 'nifty50');
  if (!parsed.success) return fail(`universe must be one of: ${UNIVERSES.join(', ')}`, 400);
  const universe = parsed.data;
  try {
    const userId = universe === 'holdings' ? await getCurrentUserId() : null;
    if (universe === 'holdings' && !userId) return fail('Not authenticated', 401);
    const data = await getHeatmap(universe, userId ? await listHoldings(userId) : []);
    return NextResponse.json({ success: true, data, error: null }, { headers: { 'Cache-Control': cacheControl(universe, data.partial) } });
  } catch (err) {
    console.error('[heatmap] failed', err);
    return fail('Market data could not be loaded. Try again in a minute.', 502);
  }
}
