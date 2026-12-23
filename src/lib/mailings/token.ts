import { createHmac, timingSafeEqual } from 'node:crypto';
import { isMailingCategory, type MailingCategory } from './categories';

// A signed link that unsubscribes one user from one category without logging in. No expiry: an old email must still work.
// The key is `EMAIL_UNSUBSCRIBE_SECRET`, or `CRON_SECRET` when that is unset, mixed with a label so the two uses never share a signature.

const LABEL = 'marketmitra-unsubscribe-v1';

const sign = (body: string, secret: string): string => createHmac('sha256', `${LABEL}:${secret}`).update(body).digest('base64url');

export function unsubscribeSecret(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return (env.EMAIL_UNSUBSCRIBE_SECRET || env.CRON_SECRET || '').trim();
}

export function signUnsubscribeToken(userId: string, category: MailingCategory, secret: string): string {
  const body = Buffer.from(JSON.stringify({ u: userId, c: category })).toString('base64url');
  return `${body}.${sign(body, secret)}`;
}

export function verifyUnsubscribeToken(token: string, secret: string): { userId: string; category: MailingCategory } | null {
  if (!secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, signature] = parts;
  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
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
