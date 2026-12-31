import { lookupClerkRecipient } from '@/lib/email/recipient';
import { maskEmail, sendHtmlEmail } from '@/lib/email/send';
import { checkRateLimit } from '@/lib/rateLimit';
import { logEvent } from '@/lib/system/eventLog';
import { withTimeout } from '@/lib/system/timeout';
import { buildAccountNoticeEmail } from './notices';
import type { AccountMail } from './service';

// The real side of the account emails (#738): Clerk for the address, the shared sender (which holds the email kill
// switch and the daily cap) for delivery. Both are time limited, so a slow provider cannot stall a deletion.

const TIMEOUT_MS = 5_000;

const sentAt = (now: Date): string =>
  `${new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(now).replace(/\s/g, ' ')} IST`;

/** No user id and no full address: the account may be about to be erased. */
async function warn(message: string): Promise<void> {
  await logEvent({ level: 'warn', source: 'email:account', message }).catch(() => undefined);
}

export const accountMailer: AccountMail = {
  async recipient(userId) {
    try {
      return await withTimeout(lookupClerkRecipient(userId), TIMEOUT_MS);
    } catch {
      return null;
    }
  },
  async send(userId, to, notice) {
    // The completion notice is sent once and cannot be provoked in a loop, so it is never held back by the limit.
    if (notice.kind !== 'deleted' && !(await checkRateLimit(new Request('http://internal'), 'accountEmail', { userId })).ok) return false;
    const mail = buildAccountNoticeEmail(notice, {
      appUrl: process.env.NEXT_PUBLIC_APP_URL || '',
      contactLine: process.env.EMAIL_CONTACT_LINE,
      sentAt: sentAt(new Date()),
    });
    try {
      const result = await withTimeout(sendHtmlEmail({ to: to.email, ...mail }), TIMEOUT_MS);
      if (!result.ok) await warn(`Account email (${notice.kind}) to ${maskEmail(to.email)} failed: ${String(result.error).replace(/[^\s<>]+@[^\s<>]+/g, '[address]')}`);
      return result.ok;
    } catch {
      // The send is not cancelled and may still arrive, so it is not reported as failed: that would repeat a reminder.
      await warn(`Account email (${notice.kind}) to ${maskEmail(to.email)} timed out`);
      return true;
    }
  },
};
