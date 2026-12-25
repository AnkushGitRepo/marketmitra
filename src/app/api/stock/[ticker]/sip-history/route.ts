import { NextResponse } from 'next/server';
import { fetchStockSipHistory } from '@/lib/stock/sipHistory';
import { isListedSymbol } from '@/lib/security/listedSymbol';

export const dynamic = 'force-dynamic';

const TICKER = /^[A-Za-z0-9&._-]{1,20}$/;

const fail = (error: string, status: number) =>
  NextResponse.json({ success: false, data: null, error }, { status });

/** Public, read-only 10Y split-adjusted closes + Nifty 50 benchmark closes for the Stock SIP simulator. */
export async function GET(_request: Request, { params }: { params: Promise<{ ticker: string }> }) {
  const { ticker } = await params;
  if (!TICKER.test(ticker)) return fail('invalid_ticker', 400);
  const symbol = ticker.toUpperCase();
  if (!(await isListedSymbol(symbol))) return fail('unknown_symbol', 404);

  try {
    const data = await fetchStockSipHistory(symbol);
    return NextResponse.json(
      { success: true, data, error: null },
      { headers: { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600' } },
    );
  } catch {
    return fail('sip_history_unavailable', 502);
  }
}
