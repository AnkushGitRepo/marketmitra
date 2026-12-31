import { sendNotice, type AccountDeps } from './service';

// The one reminder before a scheduled deletion (#738), run by the daily purge job. A user who never opens the app
// would otherwise hear nothing between scheduling and the erasure.

export const REMINDER_DAYS = 7;
const DAY_MS = 86_400_000;
/** No new reminder is started this long after the job began; the cron route has 120 seconds. */
const REMINDER_BUDGET_MS = 90_000;

/** Returns how many reminders the mail provider accepted. */
export async function sendDeletionReminders(deps: AccountDeps, limit: number, startedAt: Date): Promise<number> {
  if (!deps.hosted) return 0;
  const now = deps.now();
  const due = await deps.store.listReminderDue(now, new Date(now.getTime() + REMINDER_DAYS * DAY_MS), limit);
  let sent = 0;
  for (const { userId, deleteAfter } of due) {
    if (deps.now().getTime() - startedAt.getTime() >= REMINDER_BUDGET_MS) break;
    const to = await deps.mail.recipient(userId).catch(() => null);
    if (!to || !deleteAfter || !(await deps.store.claimReminder(userId, deleteAfter))) continue;
    if (await sendNotice(deps, userId, to, { kind: 'deletion_reminder', deleteAfter })) sent += 1;
    else await deps.store.releaseReminder(userId);
  }
  return sent;
}
