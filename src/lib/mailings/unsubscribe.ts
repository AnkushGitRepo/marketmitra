import type { MailingCategory } from './categories';
import { verifyUnsubscribeToken } from './token';

export type UnsubscribeResult = { readonly ok: true; readonly category: MailingCategory } | { readonly ok: false; readonly reason: 'invalid' | 'failed' };

/** Turns one category off for the user a signed token names. Safe to repeat; the storage write is passed in. */
export async function applyUnsubscribe(
  token: string,
  secrets: string | readonly string[],
  setPref: (userId: string, category: MailingCategory, enabled: boolean) => Promise<void>,
): Promise<UnsubscribeResult> {
  const claims = verifyUnsubscribeToken(token, secrets);
  if (!claims) return { ok: false, reason: 'invalid' };
  try {
    await setPref(claims.userId, claims.category, false);
    return { ok: true, category: claims.category };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}
