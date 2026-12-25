import { z } from 'zod';
import { DELETE_PHRASE } from '@/lib/settings/confirm';

// Account lifecycle (#535, ADR 0097). Pure: the clock is passed in and nothing here touches a database.
//
// An account is `active` (no record), `deactivated` (paused, data kept, reversible) or `pending_deletion` (paused,
// erased once the grace period has passed unless the user reactivates). "Delete now" has no state: it erases at once.

export const GRACE_PERIOD_DAYS = 30;
/** The word the user types before a deletion; the same one the other Danger Zone actions use. */
export const CONFIRM_PHRASE = DELETE_PHRASE;
const DAY_MS = 86_400_000;
/** How long the "being deleted" marker outlives a completed deletion, so a still-valid session cannot recreate data. */
export const TOMBSTONE_MS = 60 * 60 * 1000;

export type AccountStatus = 'active' | 'deactivated' | 'pending_deletion';
export type AccountAction = 'deactivate' | 'reactivate' | 'schedule_deletion' | 'delete_now';

/** The stored record. An active account has none. */
export interface AccountLifecycle {
  readonly userId: string;
  readonly status: 'deactivated' | 'pending_deletion';
  readonly requestedAt: Date;
  /** When a pending deletion becomes permanent; null for a deactivation, which never expires. */
  readonly deleteAfter: Date | null;
  /** True once an erasure has started (or finished): it can no longer be cancelled, only completed. */
  readonly forced?: boolean;
  /** Failed purge runs so far, and the earliest time to try again. */
  readonly attempts?: number;
  readonly nextAttemptAt?: Date;
}

export type Transition =
  | { readonly kind: 'set'; readonly state: AccountLifecycle }
  | { readonly kind: 'clear' }
  | { readonly kind: 'erase' }
  | { readonly kind: 'reject'; readonly reason: string };

export function deletionDate(now: Date): Date {
  return new Date(now.getTime() + GRACE_PERIOD_DAYS * DAY_MS);
}

/** A deletion that started but did not finish: due at once, so the purge job completes it. Cannot be cancelled. */
export function retryRecord(userId: string, now: Date): AccountLifecycle {
  return { userId, status: 'pending_deletion', requestedAt: now, deleteAfter: now, forced: true };
}

const RETRY_BASE_MS = 60 * 60 * 1000;

/** How long to wait after the nth failed purge: one hour, doubling, at most a day. It is never given up. */
export function retryDelayMs(attempts: number): number {
  return Math.min(RETRY_BASE_MS * 2 ** (attempts - 1), DAY_MS);
}

/** Left behind after a completed deletion for an hour: blocks the app for a lingering session, then is swept. */
export function tombstoneRecord(userId: string, now: Date): AccountLifecycle {
  return { userId, status: 'pending_deletion', requestedAt: now, deleteAfter: new Date(now.getTime() + TOMBSTONE_MS), forced: true };
}

/** What an action does to the current state. A repeated request never moves an existing deletion date. */
export function nextState(current: AccountLifecycle | null, action: AccountAction, userId: string, now: Date): Transition {
  if (current?.forced && action !== 'delete_now') {
    return { kind: 'reject', reason: 'Your account is being deleted and this cannot be cancelled.' };
  }
  switch (action) {
    case 'deactivate':
      if (current?.status === 'deactivated') return { kind: 'reject', reason: 'Your account is already deactivated.' };
      if (current?.status === 'pending_deletion') {
        return { kind: 'reject', reason: 'Deletion is scheduled. Reactivate your account first to cancel it, or let it run.' };
      }
      return { kind: 'set', state: { userId, status: 'deactivated', requestedAt: now, deleteAfter: null } };
    case 'schedule_deletion':
      if (current?.status === 'pending_deletion') return { kind: 'reject', reason: 'Deletion is already scheduled.' };
      return { kind: 'set', state: { userId, status: 'pending_deletion', requestedAt: now, deleteAfter: deletionDate(now) } };
    case 'reactivate':
      return current ? { kind: 'clear' } : { kind: 'reject', reason: 'Your account is already active.' };
    case 'delete_now':
      return { kind: 'erase' };
  }
}

/** Background work and personal access tokens stop for a deactivated or pending account. */
export function isPaused(state: AccountLifecycle | null): boolean {
  return state !== null;
}

/** Only a pending deletion expires; a deactivation stays until the user comes back. */
export function isPurgeDue(state: AccountLifecycle | null, now: Date): boolean {
  return state?.status === 'pending_deletion' && state.deleteAfter !== null && state.deleteAfter.getTime() <= now.getTime();
}

/** Whole days left, rounded up so the last day still reads 1; null when no deletion is scheduled. */
export function daysUntilDeletion(state: AccountLifecycle | null, now: Date): number | null {
  if (state?.status !== 'pending_deletion' || state.deleteAfter === null) return null;
  return Math.max(0, Math.ceil((state.deleteAfter.getTime() - now.getTime()) / DAY_MS));
}

/**
 * A Mongo filter fragment that leaves paused users out of a background job's query. Empty when nobody is paused, so
 * the common case adds nothing to the query.
 */
export function excludePausedFilter(pausedUserIds: readonly string[]): { userId?: { $nin: string[] } } {
  return pausedUserIds.length > 0 ? { userId: { $nin: [...pausedUserIds] } } : {};
}

const confirmation = z
  .string()
  .trim()
  .refine((v) => v === CONFIRM_PHRASE, { message: `type ${CONFIRM_PHRASE} to confirm` });

/** The body of `POST /api/settings/account`: the two deletions need the typed phrase, and nothing names a user. */
export const accountActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('deactivate') }),
  z.strictObject({ action: z.literal('reactivate') }),
  z.strictObject({ action: z.literal('schedule_deletion'), confirm: confirmation }),
  z.strictObject({ action: z.literal('delete_now'), confirm: confirmation }),
]);
export type AccountActionRequest = z.infer<typeof accountActionSchema>;
