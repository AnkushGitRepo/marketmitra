import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { getFundStrict } from '@/lib/funds/api';
import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import { getIposOrNull } from '@/lib/dashboard/iposApi';
import { isTrackedIndexName } from '@/lib/dashboard/yahooQuote';
import { isPriceableSymbol } from '@/lib/alerts/symbolCheck';
import { ipoBoardTrigger } from '@/lib/conviction/ipoEntry';
import { convictionInputSchema, MAX_ENTRIES_PER_USER } from '@/lib/conviction/schema';
import { listEntries, upsertEntry } from '@/lib/conviction/store';

export async function GET() {
  const userId = await getCurrentUserId({ allowPat: true });
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });
  try {
    return NextResponse.json({ success: true, data: await listEntries(userId), error: null });
  } catch (err) {
    console.error('[conviction] list failed', err);
    return NextResponse.json({ success: false, data: null, error: 'Could not load your conviction board.' }, { status: 500 });
  }
}

/** Create or update the entry for a symbol; only the fields sent change. */
export async function PUT(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });

  const parsed = convictionInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, data: null, error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 422 });
  }
  try {
    let input: Parameters<typeof upsertEntry>[1] = parsed.data;
    if ((parsed.data.kind ?? 'stock') === 'stock') {
      const { symbol, maxPe } = parsed.data;
      // A number would save a P/E alert that never fires (#1016); null still clears one saved earlier.
      if (typeof maxPe === 'number' && isTrackedIndexName(symbol)) {
        return NextResponse.json({ success: false, data: null, error: `${symbol} is an index, which has no P/E here. Leave the P/E level empty.` }, { status: 422 });
      }
      if (!(await isPriceableSymbol(parsed.data.symbol))) {
        return NextResponse.json({ success: false, data: null, error: 'That stock could not be found.' }, { status: 404 });
      }
    } else if (parsed.data.kind === 'fund') {
      // The name is looked up, never taken from the request: it goes into the alert's text.
      try {
        const fund = await getFundStrict(Number(parsed.data.symbol));
        if (!fund) {
          return NextResponse.json({ success: false, data: null, error: 'That fund could not be found.' }, { status: 404 });
        }
        input = { ...parsed.data, name: fund.base_name };
      } catch (err) {
        if (!(err instanceof DataServiceUnavailableError)) throw err;
        // No answer is not "no such fund" (#1054). An entry already on the board keeps its stored name and can still be edited.
        const onBoard = (await listEntries(userId)).some((e) => e.kind === 'fund' && e.symbol === parsed.data.symbol);
        if (!onBoard) {
          return NextResponse.json({ success: false, data: null, error: 'The data service did not answer. Try again shortly.' }, { status: 502 });
        }
      }
    } else if (parsed.data.kind === 'ipo') {
      // Same rule for an IPO: its name and the alert that still makes sense come from the data service, not the request.
      const ipos = await getIposOrNull();
      const ipo = ipos?.find((i) => i.slug === parsed.data.symbol);
      if (ipo) {
        input = { ...parsed.data, name: ipo.name, ipoTrigger: ipoBoardTrigger(ipo.status) };
      } else {
        // An IPO that has dropped off the list can still be edited if it is already on the board, but not added.
        const onBoard = (await listEntries(userId)).some((e) => e.kind === 'ipo' && e.symbol === parsed.data.symbol);
        if (!onBoard) {
          // No list is not "no such IPO" (#1039).
          if (!ipos) {
            return NextResponse.json({ success: false, data: null, error: 'The data service did not answer. Try again shortly.' }, { status: 502 });
          }
          return NextResponse.json({ success: false, data: null, error: 'That IPO could not be found.' }, { status: 404 });
        }
      }
    }
    const entry = await upsertEntry(userId, input);
    if (!entry) {
      return NextResponse.json({ success: false, data: null, error: `Your board is full (${MAX_ENTRIES_PER_USER} entries).` }, { status: 409 });
    }
    return NextResponse.json({ success: true, data: entry, error: null });
  } catch (err) {
    console.error('[conviction] upsert failed', err);
    return NextResponse.json({ success: false, data: null, error: 'Could not save this entry.' }, { status: 500 });
  }
}
