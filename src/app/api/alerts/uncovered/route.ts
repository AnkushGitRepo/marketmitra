import { NextResponse } from 'next/server';
import { z } from 'zod';
import { coverHoldings, getCoverage } from '@/lib/alerts/coverHoldings';
import { getCurrentUserId } from '@/lib/currentUserId';
import { logEvent } from '@/lib/system/eventLog';
import { validationMessage } from '@/lib/validation/message';

const coverSchema = z.object({ symbols: z.array(z.string().trim().min(1).max(40)).min(1).max(500) });

const fail = (error: string, status: number) => NextResponse.json({ success: false, data: null, error }, { status });

async function failed(what: string, error: unknown, message: string) {
  const reason = error instanceof Error ? error.message : 'unknown error';
  await logEvent({ level: 'error', source: 'alerts.cover', message: `${what} failed: ${reason}` });
  return fail(message, 500);
}

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);
  try {
    return NextResponse.json({ success: true, data: await getCoverage(userId), error: null });
  } catch (error) {
    return failed('coverage check', error, 'Could not check your holdings for price-fall alerts.');
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);

  const parsed = coverSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(validationMessage(parsed.error), 422);

  try {
    const result = await coverHoldings(userId, parsed.data.symbols);
    if (result.status === 'busy') {
      return fail('Alerts are already being added, possibly in another tab. Try again in a moment.', 409);
    }
    return NextResponse.json({ success: true, data: result, error: null });
  } catch (error) {
    return failed('adding default alerts', error, 'Could not add the alerts. Try again.');
  }
}
