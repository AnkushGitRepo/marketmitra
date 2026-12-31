import { NextResponse } from 'next/server';
import { applyUnsubscribe } from '@/lib/mailings/unsubscribe';
import { unsubscribeVerifySecrets } from '@/lib/mailings/token';
import { setMailingPref } from '@/lib/userSettings';

export const dynamic = 'force-dynamic';

// One-click unsubscribe (RFC 8058): a mail client POSTs to the `List-Unsubscribe` URL, which carries the signed token in `?t=`.
// Public by design: the signature is the authorisation. It only ever turns something off.

export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get('t') ?? '';
  const result = await applyUnsubscribe(token, unsubscribeVerifySecrets(), setMailingPref);
  if (result.ok) return NextResponse.json({ success: true, data: { category: result.category } });
  return NextResponse.json({ success: false, error: result.reason === 'invalid' ? 'This unsubscribe link is not valid.' : 'Could not unsubscribe. Try again.' }, { status: result.reason === 'invalid' ? 400 : 500 });
}
