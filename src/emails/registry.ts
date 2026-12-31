import type { TemplateName } from './render';

// Which code sends each designed email, so a template cannot sit unused without anyone noticing. `registry.test.ts` fails when a
// template is added to `TEMPLATE_NAMES` without an entry here, and when a "live" entry points at a file that no longer exists.
//   live     sent by this app today
//   clerk    sent by Clerk with Clerk's own template (using the design needs Clerk custom emails)
//   unwired  designed, but nothing sends it yet: `why` says what decision or build is missing

export type EmailStatus = 'live' | 'clerk' | 'unwired';

export interface EmailRegistryEntry {
  readonly status: EmailStatus;
  /** One line: what triggers it and who gets it. */
  readonly sentBy: string;
  /** Source files that send it (live only). */
  readonly files: readonly string[];
  /** Why it is not live (clerk and unwired only). */
  readonly why?: string;
}

export const EMAIL_REGISTRY: Readonly<Record<TemplateName, EmailRegistryEntry>> = {
  welcome: {
    status: 'live',
    sentBy: 'Once to each new hosted user, on their first visit to the app.',
    files: ['src/lib/welcome/index.ts'],
  },
  alert: {
    status: 'live',
    sentBy: 'A price, move, 52-week, trailing-stop or drawdown alert that fires, when a live quote is available.',
    files: ['src/lib/notifications/alertEmail.ts', 'src/lib/notifications/channels.ts', 'src/lib/alerts/evaluate.ts'],
  },
  notice: {
    status: 'live',
    sentBy: 'Every other notification email: IPO and IPO-watch, fund NAV, valuation, portfolio, guardrail, advisor and system notices, and any stock alert without a live quote. Also account deletion scheduled, cancelled, reminded and completed.',
    files: ['src/lib/notifications/alertEmail.ts', 'src/lib/notifications/channels.ts', 'src/lib/notifications/deliver.ts', 'src/lib/account/notices.ts'],
  },
  'morning-brief': {
    status: 'live',
    sentBy: 'The 08:30 IST analyst dispatch, when an analyst logged something material.',
    files: ['src/lib/analysts/briefEmail.ts', 'src/lib/analysts/dispatchRun.ts', 'src/lib/notifications/alertEmail.ts'],
  },
  digest: {
    status: 'live',
    sentBy: 'Weekdays at 08:00 IST, to users who opted into the daily digest.',
    files: ['src/app/api/cron/send-digest/route.ts', 'src/lib/mailings/digest.ts', 'src/lib/mailings/job.ts'],
  },
  'mitra-summary': {
    status: 'live',
    sentBy: 'Mondays at 08:30 IST, to users who opted into the weekly summary and had a question or an alert that week.',
    files: ['src/app/api/cron/send-mitra-summary/route.ts', 'src/lib/mailings/mitraSummary.ts', 'src/lib/mailings/mitraStats.ts'],
  },
  'whats-new': {
    status: 'live',
    sentBy: 'Once per published release, to users who opted in, while the release is under two weeks old (daily cron).',
    files: ['src/app/api/cron/send-whats-new/route.ts', 'src/lib/mailings/whatsNew.ts', 'src/lib/mailings/job.ts'],
  },
  promo: {
    status: 'live',
    sentBy: 'An admin sends an announcement; it goes only to users who opted into announcements, once per campaign.',
    files: ['src/app/api/system/emails/promo/route.ts', 'src/lib/mailings/job.ts'],
  },
  'verify-email': {
    status: 'clerk',
    sentBy: 'Clerk, at sign-up.',
    files: [],
    why: 'Clerk sends it with its own template; using this design needs Clerk custom email delivery.',
  },
  'password-reset': {
    status: 'clerk',
    sentBy: 'Clerk, on a password reset.',
    files: [],
    why: 'Clerk sends it with its own template; using this design needs Clerk custom email delivery.',
  },
};
