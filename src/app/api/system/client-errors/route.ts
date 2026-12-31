import { after, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';
import { recordError, routePattern } from '@/lib/system/errorReport';

export const dynamic = 'force-dynamic';

// An error boundary reporting what it caught (#1026). Any signed-in browser may call it, so the body is small and strict,
// calls are rate limited, and `recordError` scrubs the text and bounds what is stored.

const MAX_BODY_CHARS = 4096;

const schema = z.strictObject({
  name: z.string().min(1).max(80),
  message: z.string().min(1).max(500),
  path: z.string().max(200).startsWith('/'),
  boundary: z.enum(['app', 'root']),
  digest: z.string().max(64).optional(),
});

const fail = (status: number, error: string) => NextResponse.json({ success: false, data: null, error }, { status });

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return fail(401, 'Not authenticated');
  const limit = await checkRateLimit(request, 'clientError', { userId });
  if (!limit.ok) return rateLimitResponse(limit);

  const text = await request.text().catch(() => '');
  const parsed = schema.safeParse(text.length <= MAX_BODY_CHARS ? parseJson(text) : null);
  if (!parsed.success) return fail(400, 'Invalid error report');

  const { name, message, digest, path, boundary } = parsed.data;
  after(() => recordError({ source: 'error:client', error: { name, message, digest }, route: routePattern(path), meta: { boundary } }));
  return NextResponse.json({ success: true, data: null }, { status: 202 });
}
