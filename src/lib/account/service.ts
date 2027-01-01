import type { Recipient } from '@/lib/email/recipient';
import { ErasureIncompleteError, type ErasureReport } from './erasure';
import {
  daysUntilDeletion,
  isPurgeDue,
  nextState,
  retryDelayMs,
  retryRecord,
  tombstoneRecord,
  type AccountActionRequest,
  type AccountLifecycle,
  type AccountStatus,
} from './lifecycle';
import type { AccountNotice } from './notices';
import { buildErasureReceipt, type ErasureReceipt } from './receipt';

// What each account action does, in one place (#535, ADR 0097). Everything it touches comes in through `deps`, so the
// order of the destructive steps can be tested without a database or a sign-in provider.

export interface LifecycleStore {
  get(userId: string): Promise<AccountLifecycle | null>;
  /** Unconditional. Only for the forced records of a deletion, which win over anything else. */
  set(state: AccountLifecycle): Promise<void>;
  /**
   * Writes `next` only if the record is still `previous` (null: still none) and no erasure has started.
   * False when something else changed it first.
   */
  replaceIfUnchanged(previous: AccountLifecycle | null, next: AccountLifecycle): Promise<boolean>;
  /** Removes the record unless an erasure has started. False when nothing was removed. */
  cancel(userId: string): Promise<boolean>;
  recordPurgeFailure(userId: string, failure: { attempts: number; nextAttemptAt: Date }): Promise<void>;
  /** Unconditional removal, once the erasure is complete. */
  clear(userId: string): Promise<void>;
  /** Due and not backing off; never tried first, then by next attempt. */
  listPurgeDue(now: Date, limit: number): Promise<AccountLifecycle[]>;
  /**
   * Atomically marks a due pending deletion as forced, so a reactivation arriving mid-erase can no longer cancel it.
   * False when the record is gone (reactivated) or not due.
   */
  claimForPurge(userId: string, now: Date): Promise<boolean>;
  /** Cancellable pending deletions dated after `now`, up to `until`, not yet reminded; soonest first. */
  listReminderDue(now: Date, until: Date, limit: number): Promise<AccountLifecycle[]>;
  /** Atomically marks the reminder as sent. False when it already was, or the deletion was cancelled or has started. */
  claimReminder(userId: string, deleteAfter: Date): Promise<boolean>;
  /** Gives a claim back when the reminder could not be sent, so the next run tries again. */
  releaseReminder(userId: string): Promise<void>;
}

/** The account emails (#738). Hosted only. */
export interface AccountMail {
  /** The verified address on the sign-in account; null when there is none or it cannot be read. */
  recipient(userId: string): Promise<Recipient | null>;
  /** False only when it certainly did not go out; a timeout counts as sent. */
  send(userId: string, to: Recipient, notice: AccountNotice): Promise<boolean>;
}

export interface AccountDeps {
  /** Hosted has a sign-in provider and many users; self-hosted has one local user and nothing to deactivate. */
  readonly hosted: boolean;
  readonly store: LifecycleStore;
  readonly now: () => Date;
  /** Removes the user's documents from every per-user collection (not the lifecycle record). */
  readonly erase: (userId: string) => Promise<ErasureReport>;
  /** Removes the sign-in account (Clerk). Not called when self-hosted. */
  readonly deleteSignIn: (userId: string) => Promise<void>;
  /** Optional durable hashed-id DPDP erasure receipt (1-year TTL, #1168). Best effort. */
  readonly recordReceipt?: (receipt: ErasureReceipt) => Promise<void>;
  readonly mail: AccountMail;
  /** An operator event. Never carries a user id or any content, only counts. */
  readonly log: (event: { level: 'info' | 'warn'; message: string }) => Promise<void>;
}

export interface AccountStatusView {
  readonly status: AccountStatus;
  readonly hosted: boolean;
  /** True once an erasure has started: the deletion can no longer be cancelled. */
  readonly locked: boolean;
  readonly daysUntilDeletion: number | null;
  readonly deleteAfter: string | null;
}

export type ActionResult =
  | { readonly ok: true; readonly status: AccountStatus; readonly daysUntilDeletion?: number | null; readonly deleteAfter?: string | null }
  | { readonly ok: true; readonly status: 'deleted'; readonly erased: number }
  | { readonly ok: false; readonly httpStatus: 400 | 409 | 500; readonly error: string };

export async function getAccountStatus(deps: AccountDeps, userId: string): Promise<AccountStatusView> {
  const record = await deps.store.get(userId);
  return {
    status: record?.status ?? 'active',
    hosted: deps.hosted,
    locked: record?.forced === true,
    daysUntilDeletion: daysUntilDeletion(record, deps.now()),
    deleteAfter: record?.deleteAfter?.toISOString() ?? null,
  };
}

const INCOMPLETE = 'We could not finish deleting your account. Nothing more is needed from you: we will retry automatically, and you can also try again.';

const CHANGED = 'Your account changed while this was being saved. Reload the page and try again.';
const conflict: ActionResult = { ok: false, httpStatus: 409, error: CHANGED };

/**
 * Puts the account in a state the purge job picks up immediately, so a partial failure is finished, not forgotten. It
 * is forced, so the half-erased account cannot be reactivated. If even this write fails (the database is down) the
 * request still answers cleanly; the user can press delete again.
 */
async function queueRetry(deps: AccountDeps, userId: string): Promise<void> {
  try {
    await deps.store.set(retryRecord(userId, deps.now()));
  } catch {
    // Nothing more can be recorded; the caller reports the failure.
  }
}

async function readAddress(deps: AccountDeps, userId: string): Promise<Recipient | null> {
  if (!deps.hosted) return null;
  return deps.mail.recipient(userId).catch(() => null);
}

/** An email never decides whether an account action succeeded. */
export async function sendNotice(deps: AccountDeps, userId: string, to: Recipient | null, notice: AccountNotice): Promise<boolean> {
  if (!to) return false;
  return deps.mail.send(userId, to, notice).catch(() => false);
}

type EraseOutcome = { readonly ok: true; readonly erased: number } | { readonly ok: false; readonly what: string };

async function eraseEverything(deps: AccountDeps, userId: string): Promise<EraseOutcome> {
  // Read now: once the sign-in is deleted there is no address left to read.
  const address = await readAddress(deps, userId);
  let report: ErasureReport;
  try {
    report = await deps.erase(userId);
  } catch (error) {
    // Collection names only: enough to see what to look at, and never an id or any content.
    return { ok: false, what: error instanceof ErasureIncompleteError ? error.failed.join(', ') : 'data erase' };
  }
  if (deps.hosted) {
    try {
      await deps.deleteSignIn(userId);
    } catch {
      return { ok: false, what: 'sign-in account' };
    }
  }
  if (deps.recordReceipt) {
    await deps
      .recordReceipt(
        buildErasureReceipt({
          userId,
          erasedDocuments: report.total,
          signInDeleted: deps.hosted,
          completedAt: deps.now(),
        }),
      )
      .catch(() => undefined);
  }
  await sendNotice(deps, userId, address, { kind: 'deleted' });
  return { ok: true, erased: report.total };
}

export async function applyAccountAction(deps: AccountDeps, userId: string, request: AccountActionRequest): Promise<ActionResult> {
  if (!deps.hosted && request.action !== 'delete_now') {
    return { ok: false, httpStatus: 400, error: 'On a self-hosted install there is one local user, so only "Erase all my data" is available.' };
  }

  const now = deps.now();
  const current = await deps.store.get(userId);
  const transition = nextState(current, request.action, userId, now);

  if (transition.kind === 'reject') return { ok: false, httpStatus: 409, error: transition.reason };

  if (transition.kind === 'set') {
    if (!(await deps.store.replaceIfUnchanged(current, transition.state))) return conflict;
    const { deleteAfter } = transition.state;
    if (deleteAfter) await sendNotice(deps, userId, await readAddress(deps, userId), { kind: 'deletion_scheduled', deleteAfter });
    return {
      ok: true,
      status: transition.state.status,
      daysUntilDeletion: daysUntilDeletion(transition.state, now),
      deleteAfter: transition.state.deleteAfter?.toISOString() ?? null,
    };
  }

  if (transition.kind === 'clear') {
    // Nothing removed and nothing left means another request already reactivated it.
    const cancelled = await deps.store.cancel(userId);
    if (!cancelled && (await deps.store.get(userId))) return conflict;
    if (cancelled && current?.status === 'pending_deletion') {
      await sendNotice(deps, userId, await readAddress(deps, userId), { kind: 'deletion_cancelled' });
    }
    return { ok: true, status: 'active', daysUntilDeletion: null, deleteAfter: null };
  }

  // Delete now: lock the account first (paused, not cancellable), then data, then the sign-in. A failure leaves the
  // forced record in place for a retry; it never strands a half-deleted account.
  await queueRetry(deps, userId);
  const outcome = await eraseEverything(deps, userId);
  if (!outcome.ok) {
    await deps.log({ level: 'warn', message: `Account deletion incomplete (${outcome.what}); a retry is queued.` });
    return { ok: false, httpStatus: 500, error: INCOMPLETE };
  }
  await finishDeletion(deps, userId);
  await deps.log({ level: 'info', message: `Account deleted: ${outcome.erased} documents erased.` });
  return { ok: true, status: 'deleted', erased: outcome.erased };
}

/**
 * Hosted: a Clerk session token can stay valid for about a minute after the user is deleted, and an app page loaded in
 * that window would recreate preferences or send a welcome email. So the record stays for an hour as a forced
 * "being deleted" marker (the app is closed to it, and it cannot be cancelled); the purge job sweeps it again and
 * removes it. Self-hosted has no sign-in and no such session, so the record is simply removed.
 */
async function finishDeletion(deps: AccountDeps, userId: string): Promise<void> {
  try {
    if (deps.hosted) await deps.store.set(tombstoneRecord(userId, deps.now()));
    else await deps.store.clear(userId);
  } catch {
    // The data and the sign-in are already gone; a missing marker only loses the one-hour guard.
  }
}

export interface PurgeSummary {
  readonly due: number;
  readonly purged: number;
  readonly failed: number;
}

/** No new erasure is started after this long; the cron route has 120 seconds. */
const PURGE_BUDGET_MS = 80_000;

/** Erases the accounts whose 30-day grace period has passed. A failed one stays queued for the next run. */
export async function purgeDueAccounts(deps: AccountDeps, limit: number): Promise<PurgeSummary> {
  const now = deps.now();
  const due = (await deps.store.listPurgeDue(now, limit)).filter((record) => isPurgeDue(record, now));
  let purged = 0;
  let failed = 0;
  for (const record of due) {
    if (deps.now().getTime() - now.getTime() >= PURGE_BUDGET_MS) break;
    // Claim it atomically right before erasing: a user who reactivated since the list was read is left alone, and one
    // who reactivates after this point finds the deletion locked. A failed erase stays claimed, so it is retried.
    if (!(await deps.store.claimForPurge(record.userId, deps.now()))) continue;
    const outcome = await eraseEverything(deps, record.userId);
    if (outcome.ok) {
      // A first purge leaves the one-hour "being deleted" marker; a retry or the sweep of that marker just removes it.
      if (record.forced === true) await deps.store.clear(record.userId);
      else await finishDeletion(deps, record.userId);
      purged += 1;
    } else {
      failed += 1;
      const attempts = (record.attempts ?? 0) + 1;
      // Best effort: without it the account is only retried sooner.
      await deps.store
        .recordPurgeFailure(record.userId, { attempts, nextAttemptAt: new Date(deps.now().getTime() + retryDelayMs(attempts)) })
        .catch(() => undefined);
    }
  }
  if (due.length > 0) {
    await deps.log({
      level: failed > 0 ? 'warn' : 'info',
      message: `Account purge: ${purged} of ${due.length} due accounts erased${failed > 0 ? `, ${failed} will be retried` : ''}.`,
    });
  }
  return { due: due.length, purged, failed };
}
