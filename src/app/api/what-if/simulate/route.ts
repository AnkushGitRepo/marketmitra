import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { runWhatIf } from '@/lib/portfolio/runWhatIf';
import { simulateInputSchema } from '@/lib/portfolio/scenarios';

export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ success: false, data: null, error }, { status });

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);
  const parsed = simulateInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Invalid input', 422);
  try {
    return NextResponse.json({ success: true, data: await runWhatIf(userId, parsed.data.legs), error: null });
  } catch (err) {
    console.error('[what-if] simulate failed', err);
    return fail('Could not run this what-if.', 500);
  }
}
