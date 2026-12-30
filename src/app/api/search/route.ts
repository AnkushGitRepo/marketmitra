import { NextResponse } from 'next/server';
import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import { searchSymbolsStrict } from '@/lib/dashboard/fundamentalsApi';
import { SEARCH_UNAVAILABLE_MESSAGE } from '@/lib/search/client';

// A thin proxy — a narrow, deliberate exception to the "consume
// fundamentals-api directly from Server Components" rule (ADR 0012):
// live-as-you-type search needs a same-origin endpoint the browser can call
// without CORS setup on the Python service, and without exposing
// FUNDAMENTALS_API_URL to client code.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q')?.trim() ?? '';
  if (!q) {
    return NextResponse.json([]);
  }
  try {
    return NextResponse.json(await searchSymbolsStrict(q));
  } catch (err) {
    if (!(err instanceof DataServiceUnavailableError)) throw err;
    return NextResponse.json({ error: SEARCH_UNAVAILABLE_MESSAGE }, { status: 503 });
  }
}
