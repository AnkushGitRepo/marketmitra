import type { RenderedEmail } from '@/emails/emails';
import type { Recipient } from '@/lib/email/recipient';
import type { SendResult } from '@/lib/email/send';

// One send run for one category: who is opted in, what to say to each, and a claim so nobody is mailed twice (ADR 0115).
// Every I/O step is passed in, so the whole thing tests without a database or a mail provider.

export interface MailingDeps {
  /** The user ids who opted in. */
  readonly audience: () => Promise<readonly string[]>;
  /** Their verified address, or null when there is none. */
  readonly recipient: (userId: string) => Promise<Recipient | null>;
  /** The email for this user, or null when there is nothing worth sending them. */
  readonly build: (userId: string, recipient: Recipient) => Promise<RenderedEmail | null>;
  /** Reserves this user for this run's key; false when already reserved (already sent). */
  readonly claim: (userId: string) => Promise<boolean>;
  /** Gives the reservation back, so a failed send can be tried again on the next run. */
  readonly release: (userId: string) => Promise<void>;
  readonly send: (userId: string, to: string, email: RenderedEmail) => Promise<SendResult>;
}

export interface MailingReport {
  readonly audience: number;
  readonly sent: number;
  readonly alreadySent: number;
  readonly noAddress: number;
  readonly nothingToSend: number;
  readonly failed: number;
}

type Outcome = keyof Omit<MailingReport, 'audience'>;

async function one(deps: MailingDeps, userId: string): Promise<Outcome> {
  const recipient = await deps.recipient(userId);
  if (!recipient) return 'noAddress';
  const email = await deps.build(userId, recipient);
  if (!email) return 'nothingToSend';
  if (!(await deps.claim(userId))) return 'alreadySent';
  const result = await deps.send(userId, recipient.email, email).catch((): SendResult => ({ ok: false, error: 'send threw' }));
  if (result.ok) return 'sent';
  await deps.release(userId).catch(() => undefined); // only reached after this run's own claim
  return 'failed';
}

export async function runMailing(deps: MailingDeps): Promise<MailingReport> {
  const users = await deps.audience();
  const counts: Record<Outcome, number> = { sent: 0, alreadySent: 0, noAddress: 0, nothingToSend: 0, failed: 0 };
  for (const userId of users) {
    let outcome: Outcome;
    try {
      outcome = await one(deps, userId);
    } catch {
      outcome = 'failed';
    }
    counts[outcome] += 1;
  }
  return { audience: users.length, ...counts };
}
