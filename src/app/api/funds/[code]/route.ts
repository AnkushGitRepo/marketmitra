import { NextResponse } from 'next/server';
import { FUND_CACHE_HEADERS, notFound, resolveSchemeCode, unavailable } from '@/lib/funds/http';
import { getFundOrUnavailable } from '@/lib/funds/readFund';

// Public, read-only. One scheme: latest NAV, returns, risk ratios and, when disclosed,
// expense ratio, AUM, exit load and manager. A figure that is null is unavailable, not zero.
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const resolved = await resolveSchemeCode(params);
  if ('response' in resolved) return resolved.response;
  const fund = await getFundOrUnavailable(resolved.code);
  if (fund === 'unavailable') return unavailable();
  return fund ? NextResponse.json(fund, { headers: FUND_CACHE_HEADERS }) : notFound();
}
