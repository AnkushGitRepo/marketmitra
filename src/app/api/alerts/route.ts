import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { createAlertSchema } from '@/lib/alerts/schemas';
import { isPriceableSymbol, unknownSymbolMessage } from '@/lib/alerts/symbolCheck';
import { isTrackedIndexName } from '@/lib/dashboard/yahooQuote';
import { MAX_ALERTS_PER_USER, countAlerts, createAlert, listAlerts, upsertIpoWatch, upsertPortfolioRules } from '@/lib/alerts/store';
import type { AlertParams, IpoWatchParams, PortfolioRulesParams } from '@/lib/alerts/types';
import { validationMessage } from '@/lib/validation/message';

export async function GET() {
  const userId = await getCurrentUserId({ allowPat: true });
  if (!userId) {
    return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  }
  const alerts = await listAlerts(userId);
  return NextResponse.json({ success: true, data: alerts });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createAlertSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: validationMessage(parsed.error) }, { status: 422 });
  }

  const d = parsed.data;

  // The IPO-watch subscription is one-per-user — upsert, don't stack.
  if (d.type === 'ipo_watch') {
    const alert = await upsertIpoWatch(userId, d.params as IpoWatchParams);
    return NextResponse.json({ success: true, data: alert }, { status: 200 });
  }

  // So are the portfolio rules.
  if (d.type === 'portfolio_rules') {
    const alert = await upsertPortfolioRules(userId, d.params as PortfolioRulesParams);
    return NextResponse.json({ success: true, data: alert }, { status: 200 });
  }

  if ((await countAlerts(userId)) >= MAX_ALERTS_PER_USER) {
    return NextResponse.json(
      { success: false, error: `You can keep up to ${MAX_ALERTS_PER_USER} alerts. Delete one you no longer need first.` },
      { status: 422 }
    );
  }

  const symbol = 'symbol' in d && d.symbol ? d.symbol : null;
  if (d.type === 'valuation_pe' && isTrackedIndexName(d.symbol)) {
    return NextResponse.json(
      { success: false, error: `${d.symbol} is an index, which has no P/E here. Choose a company for a P/E alert.` },
      { status: 422 }
    );
  }
  if (symbol && !(await isPriceableSymbol(symbol))) {
    return NextResponse.json({ success: false, error: unknownSymbolMessage(symbol) }, { status: 422 });
  }

  const alert = await createAlert(userId, {
    type: d.type,
    symbol,
    params: d.params as Omit<AlertParams, 'type'>,
    note: d.note ?? null,
    rearm: d.rearm,
    cooldownMinutes: d.cooldownMinutes,
  });
  return NextResponse.json({ success: true, data: alert }, { status: 201 });
}
