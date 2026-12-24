import { NextResponse } from 'next/server';
import { getNewsOrNull } from '@/lib/dashboard/newsApi';

// Each symbol that has no stored news can cost the data service an outbound fetch, so the list is bounded and checked.
const MAX_SYMBOLS = 10;
const SYMBOL_RE = /^[A-Z0-9&.-]{1,20}$/;

// Thin same-origin proxy to fundamentals-api's GET /news, so the
// /news client can paginate ("load more") and switch the
// holdings filter without a round-trip through a full server render or
// exposing FUNDAMENTALS_API_URL to the browser. Same narrow exception as
// /api/search (ADR 0012). News is public — no auth.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const symbols = searchParams
    .get('symbols')
    ?.split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => SYMBOL_RE.test(s))
    .slice(0, MAX_SYMBOLS);
  const limitRaw = Number(searchParams.get('limit'));
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 && limitRaw <= 50 ? limitRaw : 20;
  const cursor = searchParams.get('cursor');

  const page = await getNewsOrNull({ symbols, limit, cursor });
  if (page === null) return NextResponse.json({ error: 'The news service is unavailable.' }, { status: 502 });
  return NextResponse.json(page);
}
