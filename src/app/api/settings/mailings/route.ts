import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { AVAILABLE_CATEGORIES, MAILING_CATEGORIES, MAILING_INFO } from '@/lib/mailings/categories';
import { getMailingPrefs, setMailingPref } from '@/lib/userSettings';

export const dynamic = 'force-dynamic';

// The optional emails a user can turn on (ADR 0115): all off until they do. Only categories that have a sender are offered.

async function view(userId: string) {
  const prefs = await getMailingPrefs(userId);
  return AVAILABLE_CATEGORIES.map((category) => ({ category, ...MAILING_INFO[category], enabled: prefs[category] }));
}

export async function GET() {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  return NextResponse.json({ success: true, data: await view(userId) });
}

const putSchema = z.object({
  category: z.enum(MAILING_CATEGORIES).refine((c) => AVAILABLE_CATEGORIES.includes(c), 'That email is not available yet'),
  enabled: z.boolean(),
});

export async function PUT(request: Request) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  const parsed = putSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: 'Invalid request' }, { status: 422 });
  await setMailingPref(userId, parsed.data.category, parsed.data.enabled);
  return NextResponse.json({ success: true, data: await view(userId) });
}
