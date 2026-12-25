import { isHosted } from '@/lib/deployment-mode';
import { normaliseAppUrl, type RenderedEmail } from '@/emails/emails';
import { lookupClerkRecipient, type Recipient } from '@/lib/email/recipient';
import { sendHtmlEmail } from '@/lib/email/send';
import { mailingAudience } from './audienceQuery';
import type { MailingCategory } from './categories';
import { claimMailing, releaseMailing } from './ledger';
import { runMailing, type MailingReport } from './run';
import { unsubscribeHeaders, unsubscribeSecret, unsubscribeUrlFor } from './token';

// Wires one send run to the real audience, recipient lookup, ledger and mail provider (ADR 0115).

export interface MailContext {
  readonly userId: string;
  readonly recipient: Recipient;
  readonly appUrl: string;
  readonly contactLine: string | undefined;
  /** Signed link for this user and category; goes in the email footer and the List-Unsubscribe header. */
  readonly unsubscribeUrl: string;
}

export class MailingNotConfigured extends Error {}

export interface MailingJob {
  readonly category: MailingCategory;
  /** What makes this send unique per user: the day, the week, the version or the campaign. */
  readonly key: string;
  readonly build: (ctx: MailContext) => Promise<RenderedEmail | null> | RenderedEmail | null;
}

/** Self-host serves only the single local user, whose address is ALERT_EMAIL_TO; hosted looks up a verified Clerk address. */
async function recipientFor(userId: string): Promise<Recipient | null> {
  if (isHosted()) return lookupClerkRecipient(userId).catch(() => null);
  const to = process.env.ALERT_EMAIL_TO?.trim();
  return to ? { email: to, name: null } : null;
}

export async function sendMailing(job: MailingJob): Promise<MailingReport> {
  const secret = unsubscribeSecret();
  if (!secret) throw new MailingNotConfigured('Set EMAIL_UNSUBSCRIBE_SECRET (or CRON_SECRET) so every email can carry a working unsubscribe link.');
  const appUrl = normaliseAppUrl(process.env.NEXT_PUBLIC_APP_URL);
  const contactLine = process.env.EMAIL_CONTACT_LINE;
  const urls = new Map<string, string>();
  const unsubscribeFor = (userId: string) => urls.get(userId) ?? urls.set(userId, unsubscribeUrlFor(appUrl, userId, job.category, secret)).get(userId)!;

  return runMailing({
    audience: () => mailingAudience(job.category, isHosted() ? undefined : 'local'),
    recipient: recipientFor,
    build: (userId, recipient) => Promise.resolve(job.build({ userId, recipient, appUrl, contactLine, unsubscribeUrl: unsubscribeFor(userId) })),
    claim: (userId) => claimMailing(userId, job.category, job.key),
    release: (userId) => releaseMailing(userId, job.category, job.key),
    send: (userId, to, email) => sendHtmlEmail({ to, ...email, headers: unsubscribeHeaders(unsubscribeFor(userId)) }),
  });
}
