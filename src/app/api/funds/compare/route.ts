import { NextResponse } from 'next/server';
import { bestByRow, hasExtraCompareCodes, MAX_COMPARE, parseCompareCodes } from '@/lib/funds/compare';
import { compareSummary } from '@/lib/funds/compareSummary';
import { badRequest, FUND_CACHE_HEADERS, unavailable } from '@/lib/funds/http';
import { getFundOrUnavailable } from '@/lib/funds/readFund';
import type { FundDetail } from '@/lib/funds/types';

// Public, read-only. Two or three funds side by side: each fund's detail, in the order asked,
// plus the winner of every comparison row (a tie or a missing figure never wins) and a plain-language trade-off
// summary. This endpoint is public, so the summary never uses anyone's portfolio; the portfolio fit is
// GET /api/funds/{code}/xray, per fund, for the signed-in user.
export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get('codes');
  const codes = parseCompareCodes(raw);
  if (codes.length < 2 || hasExtraCompareCodes(raw)) {
    return badRequest('invalid_codes', `codes must list 2 to ${MAX_COMPARE} different scheme codes, like codes=122639,149329`);
  }

  const found = await Promise.all(codes.map((code) => getFundOrUnavailable(code)));
  // A comparison with a fund missing says little, and a code that could not be asked about is not an unknown one.
  if (found.includes('unavailable')) return unavailable();
  const missing = codes.filter((_, i) => found[i] === null);
  if (missing.length > 0) {
    return NextResponse.json(
      { error: 'not_found', message: `No mutual fund with scheme code ${missing.join(', ')}.` },
      { status: 404 },
    );
  }

  const funds = found.filter((fund): fund is FundDetail => fund !== null && fund !== 'unavailable');
  return NextResponse.json({ funds, best: bestByRow(funds), summary: compareSummary(funds, null) }, { headers: FUND_CACHE_HEADERS });
}
