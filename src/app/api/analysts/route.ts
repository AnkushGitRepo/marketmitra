import { NextResponse } from 'next/server';
import { z } from 'zod';
import { loadDeskData } from '@/lib/analysts/deskData';
import { ensureAnalystIndexes, MAX_ANALYSTS_PER_USER, spawnAnalyst } from '@/lib/analysts/store';
import { getCurrentUserId } from '@/lib/currentUserId';
import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import { getCompanyStrict } from '@/lib/dashboard/fundamentalsApi';
import { withRateLimit } from '@/lib/rateLimit';
import { validationMessage } from '@/lib/validation/message';

export const dynamic = 'force-dynamic';

// Analyst Desk (ADR 0058). Session only: these endpoints control unattended use of the user's own AI key.
const deploySchema = z.object({ symbol: z.string().trim().min(1).max(20) });

export async function GET() {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  try {
    return NextResponse.json({ success: true, data: await loadDeskData(userId) });
  } catch {
    return NextResponse.json({ success: false, error: 'Could not load your analysts' }, { status: 500 });
  }
}

async function handlePOST(request: Request) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  const parsed = deploySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: validationMessage(parsed.error) }, { status: 422 });
  const symbol = parsed.data.symbol.toUpperCase();

  let company;
  try {
    company = await getCompanyStrict(symbol);
  } catch (error) {
    if (!(error instanceof DataServiceUnavailableError)) throw error;
    return NextResponse.json({ success: false, error: 'The data service did not answer. Try again shortly.' }, { status: 502 });
  }
  if (!company) {
    return NextResponse.json({ success: false, error: `Could not find "${symbol}". Check the NSE symbol.` }, { status: 404 });
  }
  try {
    await ensureAnalystIndexes().catch(() => undefined);
    const analyst = await spawnAnalyst(userId, symbol, 'watcher');
    if (!analyst) {
      return NextResponse.json({ success: false, error: `You can have at most ${MAX_ANALYSTS_PER_USER} analysts. Remove one first.` }, { status: 409 });
    }
    return NextResponse.json({ success: true, data: { symbol: analyst.symbol, status: analyst.status } }, { status: 201 });
  } catch {
    return NextResponse.json({ success: false, error: 'Could not deploy the analyst' }, { status: 500 });
  }
}

// Each deploy looks the company up and queues a dossier paid with the user's key.
export const POST = withRateLimit(handlePOST, 'ai');
