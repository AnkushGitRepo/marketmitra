import { NextResponse } from 'next/server';
import { runStockSipPage } from '@/lib/dashboard/stockSip';
import {
  parseStockSipParams,
  SEBI_SIP_DISCLAIMER,
  withStockSipDefaults,
} from '@/lib/screener/sipSchema';

export const dynamic = 'force-dynamic';

/** Public, read-only precomputed historical Stock SIP screener endpoint (#463, ADR 0088). */
export async function GET(request: Request) {
  const parsed = parseStockSipParams(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return NextResponse.json(
      { success: false, data: null, error: parsed.message },
      { status: 400 },
    );
  }

  const appliedFilters = withStockSipDefaults(parsed.filters);
  const page = await runStockSipPage(appliedFilters);

  if (page.unavailable) {
    return NextResponse.json(
      {
        success: false,
        data: null,
        error: 'The Stock SIP data is not available right now. Try again in a moment.',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json(
    {
      success: true,
      data: {
        rows: page.rows,
        total: page.total,
        appliedFilters,
        note: SEBI_SIP_DISCLAIMER,
      },
      error: null,
    },
    {
      headers: {
        'X-Total-Count': String(page.total),
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
      },
    },
  );
}
