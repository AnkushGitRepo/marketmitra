import { buildNoticeEmail, normaliseAppUrl, type RenderedEmail } from '@/emails/emails';

// What each account email says (#738). Transactional: they answer something done to the account, so they carry no
// opt-in (ADR 0115). Pure, so the wording is tested without a mail provider.

export type AccountNotice =
  | { readonly kind: 'deletion_scheduled' | 'deletion_reminder'; readonly deleteAfter: Date }
  | { readonly kind: 'deletion_cancelled' | 'deleted' };

export interface AccountNoticeContext {
  readonly appUrl: string;
  readonly contactLine?: string;
  /** e.g. "2:41 PM IST" */
  readonly sentAt: string;
}

const indiaDate = (date: Date): string =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(date);

const CANCEL = 'To keep your account, sign in and press Reactivate before that date.';
const NOT_YOU = 'If you did not ask for this, sign in, press Reactivate and change your password.';

function wording(notice: AccountNotice): { title: string; body: readonly string[] } {
  switch (notice.kind) {
    case 'deletion_scheduled':
      return {
        title: 'Your account is scheduled for deletion',
        body: [
          `Your account and its data will be permanently deleted on or after ${indiaDate(notice.deleteAfter)}.`,
          'Until then your alerts, analyst checks, emails and API tokens are paused, so nothing will tell you about your holdings.',
          CANCEL,
          NOT_YOU,
        ],
      };
    case 'deletion_reminder':
      return {
        title: 'Your account will be deleted soon',
        body: [
          `Your account and its data will be permanently deleted on or after ${indiaDate(notice.deleteAfter)}. This cannot be undone.`,
          CANCEL,
        ],
      };
    case 'deletion_cancelled':
      return {
        title: 'Your account deletion is cancelled',
        body: [
          'Your account is active again and will not be deleted. Alerts, analyst checks, emails and API tokens are on again.',
          'If you did not do this, sign in and change your password.',
        ],
      };
    case 'deleted':
      return {
        title: 'Your account has been deleted',
        body: [
          'Your MarketMitra account, its sign-in and the data in it have been erased. Backups expire on their own schedule.',
          'This is the last email about this account.',
        ],
      };
  }
}

export function buildAccountNoticeEmail(notice: AccountNotice, context: AccountNoticeContext): RenderedEmail {
  const base = normaliseAppUrl(context.appUrl);
  const { title, body } = wording(notice);
  return buildNoticeEmail({
    kind: 'account',
    title,
    body: body.join('\n'),
    url: notice.kind === 'deleted' ? base : `${base}/settings`,
    manageUrl: `${base}/privacy`,
    sentAt: context.sentAt,
    appUrl: base,
    contactLine: context.contactLine,
  });
}
