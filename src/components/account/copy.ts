// What each account action says it does (#535). One place, so the Settings panel and the gate page never disagree.

export const COPY = {
  deactivate: {
    label: 'Deactivate my account',
    button: 'Deactivate',
    hint: 'Pauses alerts, analyst checks, emails and API tokens. Nothing is deleted. Sign in any time and press Reactivate to carry on exactly where you left off.',
  },
  schedule: {
    label: 'Delete my account in 30 days',
    button: 'Delete in 30 days',
    title: 'Delete your account in 30 days?',
    hint: 'Pauses your account now and permanently erases it after 30 days. Sign in and press Reactivate at any time before then to cancel. We email you when you schedule it and again about 7 days before.',
    body: 'Your account is paused now. After 30 days your data and your sign-in are permanently erased, unless you sign in and cancel first.',
  },
  now: {
    label: 'Delete my account now',
    button: 'Delete now',
    title: 'Permanently delete your account now?',
    hint: 'Immediately and permanently erases your holdings, notes, alerts, analysts, Mitra chats and memory, saved keys and settings, and your sign-in. This cannot be undone.',
    body: 'This erases everything now: holdings, journal, notes, alerts, analysts, Mitra chats and memory, your saved AI keys and access tokens, and your sign-in. It cannot be undone and we cannot recover it.',
    review: 'This is the last step. These are erased as soon as you confirm, and cannot be recovered:',
    items: ['Holdings, watchlists and journal', 'Notes, alerts and analysts', 'Mitra chats and memory', 'Saved AI keys, access tokens and settings', 'Your sign-in'],
  },
  erase: {
    label: 'Erase all my data',
    button: 'Erase all data',
    title: 'Erase all data on this install?',
    hint: 'Permanently erases everything this install stores for the local user. There is no sign-in to remove.',
    body: 'This erases every holding, note, alert, analyst, chat, saved key and setting stored by this install. It cannot be undone.',
    review: 'This is the last step. These are erased as soon as you confirm, and cannot be recovered:',
    items: ['Holdings, watchlists and journal', 'Notes, alerts and analysts', 'Mitra chats and memory', 'Saved keys and settings'],
  },
} as const;

/** The public page shown after a "Delete now" succeeds. */
export const ACCOUNT_DELETED_PATH = '/account-deleted';

export function deletionDateText(deleteAfter: string | null): string {
  if (!deleteAfter) return 'soon';
  return new Date(deleteAfter).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
}
