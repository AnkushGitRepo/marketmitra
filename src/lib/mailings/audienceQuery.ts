import { listPausedUserIds } from '@/lib/account/lifecycleStore';
import { listOptedIn } from '@/lib/userSettings';
import { withoutPausedUsers } from './audience';
import type { MailingCategory } from './categories';

/** Who may receive a mailing of this category: opted in, and not paused. */
export async function mailingAudience(category: MailingCategory, onlyUserId?: string): Promise<string[]> {
  const [optedIn, paused] = await Promise.all([listOptedIn(category, onlyUserId), listPausedUserIds()]);
  return withoutPausedUsers(optedIn, paused);
}
