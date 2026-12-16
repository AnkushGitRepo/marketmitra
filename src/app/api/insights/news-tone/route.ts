import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { withRateLimit } from '@/lib/rateLimit';
import { scoreHeadlines } from '@/lib/ai/decision/use';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const MAX_ITEMS = 30;

const bodySchema = z.object({
  items: z
    .array(z.object({ id: z.string().min(1).max(2000), title: z.string().trim().min(1).max(500), summary: z.string().max(2000).nullish() }))
    .min(1)
    .max(MAX_ITEMS),
});

const STATUS = { invalid_key: 502, unavailable: 502, rate_limited: 429, provider_error: 502, bad_response: 502, empty_input: 400 } as const;

function fail(error: string, status: number) {
  return NextResponse.json({ success: false, data: null, error }, { status });
}

/**
 * Re-reads the tone of up to 30 news headlines with Gemini Decision 2, using the signed-in user's own Gemini key (#561, ADR 0104). The
 * headlines are public; nothing is stored. Headlines the model is not confident about are left out so the caller keeps their existing tone.
 */
async function handlePOST(req: Request) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return fail('Not authenticated', 401);

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(`Send {"items": [{"id", "title"}]} with 1 to ${MAX_ITEMS} headlines.`, 400);

  const items = parsed.data.items.map((i) => ({ id: i.id, title: i.title, summary: i.summary ?? null }));
  const result = await scoreHeadlines(userId, items);
  if (!result.ok) {
    if (result.error === 'no_key') return fail('no_gemini_key', 422);
    return fail(result.error, STATUS[result.error]);
  }
  return NextResponse.json({ success: true, data: { tones: result.tones, requested: items.length }, error: null });
}

export const POST = withRateLimit(handlePOST, 'ai');
