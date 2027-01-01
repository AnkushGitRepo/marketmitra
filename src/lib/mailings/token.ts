import { createHmac, timingSafeEqual } from 'node:crypto';
import { isMailingCategory, type MailingCategory } from './categories';

// A signed link that unsubscribes one user from one category without logging in. No expiry: an old email must still work.
// Signed with `EMAIL_UNSUBSCRIBE_SECRET` (required for signing when hosted; self-host may fall back to `CRON_SECRET`),
// mixed with a label so the two uses never share a signature.
// Both are accepted when checking, so setting the dedicated key does not break the links in emails already sent (#661).

const LABEL = 'marketmitra-unsubscribe-v1';

const sign = (body: string, secret: string): string => createHmac('sha256', `${LABEL}:${secret}`).update(body).digest('base64url');

type Env = Readonly<Record<string, string | undefined>>;

/** The keys a link may be signed with, the signing key first. */
export function unsubscribeVerifySecrets(env: Env = process.env): readonly string[] {
  return [env.EMAIL_UNSUBSCRIBE_SECRET, env.CRON_SECRET].map((key) => key?.trim() ?? '').filter(Boolean);
}

export function unsubscribeSecret(env: Env = process.env): string {
  const dedicated = env.EMAIL_UNSUBSCRIBE_SECRET?.trim() ?? '';
  if (dedicated) return dedicated;
  // Hosted mode refuses to sign new links with CRON_SECRET; older links still verify via unsubscribeVerifySecrets (#661).
  if (env.NEXT_PUBLIC_DEPLOYMENT_MODE === 'hosted') return '';
  return env.CRON_SECRET?.trim() ?? '';
}

export function signUnsubscribeToken(userId: string, category: MailingCategory, secret: string): string {
  const body = Buffer.from(JSON.stringify({ u: userId, c: category })).toString('base64url');
  return `${body}.${sign(body, secret)}`;
}

const signedWith = (body: string, signature: string, secret: string): boolean => {
  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
};

export function verifyUnsubscribeToken(token: string, secrets: string | readonly string[]): { userId: string; category: MailingCategory } | null {
  const keys = (typeof secrets === 'string' ? [secrets] : secrets).filter(Boolean);
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, signature] = parts;
  if (!keys.some((key) => signedWith(body, signature, key))) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { u?: unknown; c?: unknown };
    return typeof data.u === 'string' && data.u && isMailingCategory(data.c) ? { userId: data.u, category: data.c } : null;
  } catch {
    return null;
  }
}

export function unsubscribeUrlFor(baseUrl: string, userId: string, category: MailingCategory, secret: string): string {
  return `${baseUrl}/unsubscribe?t=${signUnsubscribeToken(userId, category, secret)}`;
}

/** The headers that put an Unsubscribe button in the mail client and let it unsubscribe with one request (RFC 8058). */
export function unsubscribeHeaders(url: string): Record<string, string> {
  return { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
}
