import { describe, expect, it, vi } from 'vitest';
import { ErasureIncompleteError } from './erasure';
import type { AccountLifecycle } from './lifecycle';
import type { AccountNotice } from './notices';
import { sendDeletionReminders } from './reminders';
import { applyAccountAction, getAccountStatus, purgeDueAccounts, type AccountDeps, type LifecycleStore } from './service';

const NOW = new Date('2026-12-12T10:00:00.000Z');
const DAY = 86_400_000;

function memoryStore(initial: AccountLifecycle[] = []): LifecycleStore & { records: Map<string, AccountLifecycle> } {
  const records = new Map(initial.map((r) => [r.userId, r]));
  const reminded = new Set<string>();
  return {
    records,
    get: async (id) => records.get(id) ?? null,
    set: async (state) => void records.set(state.userId, state),
    clear: async (id) => void records.delete(id),
    replaceIfUnchanged: async (previous, next) => {
      const r = records.get(next.userId) ?? null;
      const same = previous === null ? r === null : r !== null && !r.forced && r.status === previous.status && r.requestedAt.getTime() === previous.requestedAt.getTime();
      if (same) records.set(next.userId, next);
      return same;
    },
    cancel: async (id) => {
      const r = records.get(id);
      if (!r || r.forced) return false;
      records.delete(id);
      return true;
    },
    recordPurgeFailure: async (id, failure) => {
      const r = records.get(id);
      if (r) records.set(id, { ...r, ...failure });
    },
    listReminderDue: async (now, until, limit) =>
      [...records.values()]
        .filter((r) => r.status === 'pending_deletion' && !r.forced && !reminded.has(r.userId))
        .filter((r) => r.deleteAfter!.getTime() > now.getTime() && r.deleteAfter!.getTime() <= until.getTime())
        .slice(0, limit),
    claimReminder: async (id) => {
      if (reminded.has(id) || !records.has(id)) return false;
      reminded.add(id);
      return true;
    },
    releaseReminder: async (id) => void reminded.delete(id),
    claimForPurge: async (id, now) => {
      const r = records.get(id);
      if (!r || r.status !== 'pending_deletion' || r.deleteAfter!.getTime() > now.getTime()) return false;
      records.set(id, { ...r, forced: true });
      return true;
    },
    listPurgeDue: async (now, limit) =>
      [...records.values()]
        .filter((r) => r.status === 'pending_deletion' && r.deleteAfter!.getTime() <= now.getTime())
        .filter((r) => !r.nextAttemptAt || r.nextAttemptAt.getTime() <= now.getTime())
        .sort((a, b) => (a.nextAttemptAt?.getTime() ?? 0) - (b.nextAttemptAt?.getTime() ?? 0))
        .slice(0, limit),
  };
}

function setup(opts: { hosted?: boolean; records?: AccountLifecycle[]; eraseFails?: boolean; signInFails?: boolean; noAddress?: boolean; mailFails?: boolean } = {}) {
  const mails: Array<{ to: string; notice: AccountNotice }> = [];
  const order: string[] = [];
  const store = memoryStore(opts.records);
  const deps: AccountDeps = {
    hosted: opts.hosted ?? true,
    store,
    now: () => NOW,
    erase: vi.fn(async (userId: string) => {
      order.push(`erase:${userId}`);
      if (opts.eraseFails) throw new ErasureIncompleteError(['alerts']);
      return { collections: { holdings: 3 }, total: 3 };
    }),
    deleteSignIn: vi.fn(async (userId: string) => {
      order.push(`signin:${userId}`);
      if (opts.signInFails) throw new Error('clerk down');
    }),
    log: vi.fn(async () => undefined),
    mail: {
      recipient: vi.fn(async (userId: string) => {
        order.push(`address:${userId}`);
        return opts.noAddress ? null : { email: `${userId}@example.com`, name: null };
      }),
      send: vi.fn(async (_userId: string, to: { email: string }, notice: AccountNotice) => {
        order.push(`mail:${notice.kind}`);
        if (opts.mailFails) throw new Error('mail down');
        mails.push({ to: to.email, notice });
        return true;
      }),
    },
  };
  return { deps, store, order, mails };
}

const pending = (userId: string, deleteAfter: Date): AccountLifecycle => ({ userId, status: 'pending_deletion', requestedAt: new Date(NOW.getTime() - 31 * DAY), deleteAfter });

describe('getAccountStatus', () => {
  it('reads active, deactivated and pending, with the days left', async () => {
    const { deps, store } = setup();
    expect(await getAccountStatus(deps, 'u1')).toEqual({ status: 'active', hosted: true, locked: false, daysUntilDeletion: null, deleteAfter: null });
    await applyAccountAction(deps, 'u1', { action: 'deactivate' });
    expect(await getAccountStatus(deps, 'u1')).toMatchObject({ status: 'deactivated', daysUntilDeletion: null });
    store.records.set('u1', pending('u1', new Date(NOW.getTime() + 12 * DAY)));
    expect(await getAccountStatus(deps, 'u1')).toMatchObject({ status: 'pending_deletion', daysUntilDeletion: 12, deleteAfter: new Date(NOW.getTime() + 12 * DAY).toISOString() });
  });
});

describe('applyAccountAction: reversible actions', () => {
  it('deactivates without erasing anything', async () => {
    const { deps, store } = setup();
    const r = await applyAccountAction(deps, 'u1', { action: 'deactivate' });
    expect(r).toMatchObject({ ok: true, status: 'deactivated' });
    expect(store.records.get('u1')?.status).toBe('deactivated');
    expect(deps.erase).not.toHaveBeenCalled();
    expect(deps.deleteSignIn).not.toHaveBeenCalled();
  });

  it('schedules deletion 30 days out without erasing yet, and cancelling it restores the account', async () => {
    const { deps, store } = setup();
    const r = await applyAccountAction(deps, 'u1', { action: 'schedule_deletion', confirm: 'DELETE' });
    expect(r).toMatchObject({ ok: true, status: 'pending_deletion', daysUntilDeletion: 30 });
    expect(deps.erase).not.toHaveBeenCalled();
    expect(await applyAccountAction(deps, 'u1', { action: 'reactivate' })).toMatchObject({ ok: true, status: 'active' });
    expect(store.records.has('u1')).toBe(false);
  });

  it('refuses a nonsensical change with a 409 and a reason', async () => {
    const { deps } = setup();
    const r = await applyAccountAction(deps, 'u1', { action: 'reactivate' });
    expect(r).toMatchObject({ ok: false, httpStatus: 409 });
  });
});

describe('applyAccountAction: delete now', () => {
  it('erases the data first, then the sign-in, then leaves a one-hour "being deleted" marker, and reports counts only', async () => {
    const { deps, store, order } = setup({ records: [{ userId: 'u1', status: 'deactivated', requestedAt: NOW, deleteAfter: null }] });
    const r = await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' });
    expect(r).toEqual({ ok: true, status: 'deleted', erased: 3 });
    expect(order).toEqual(['address:u1', 'erase:u1', 'signin:u1', 'mail:deleted']);
    // A session token can outlive the sign-in for about a minute; the marker keeps the app closed to it and is swept later.
    expect(store.records.get('u1')).toMatchObject({ status: 'pending_deletion', forced: true, deleteAfter: new Date(NOW.getTime() + 60 * 60 * 1000) });
    expect(deps.log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(deps.log).mock.calls)).not.toContain('u1'); // the log never carries the user id
  });

  it('a deletion in progress cannot be cancelled, even though it is only waiting for the purge', async () => {
    const { deps, store } = setup();
    await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' });
    const r = await applyAccountAction(deps, 'u1', { action: 'reactivate' });
    expect(r).toMatchObject({ ok: false, httpStatus: 409 });
    expect(store.records.get('u1')?.forced).toBe(true);
  });

  it('never deletes the sign-in when the data erasure was incomplete, and queues a retry', async () => {
    const { deps, store } = setup({ eraseFails: true });
    const r = await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' });
    expect(r).toMatchObject({ ok: false, httpStatus: 500 });
    expect(deps.deleteSignIn).not.toHaveBeenCalled();
    const queued = store.records.get('u1');
    expect(queued?.status).toBe('pending_deletion');
    expect(queued!.deleteAfter!.getTime()).toBeLessThanOrEqual(NOW.getTime()); // due immediately: the purge job finishes it
    expect(queued?.forced).toBe(true); // and the half-erased account cannot be reactivated
  });

  it('names the collections that failed in the operator log (names only, never an id)', async () => {
    const { deps } = setup({ eraseFails: true });
    await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' });
    const logged = JSON.stringify(vi.mocked(deps.log).mock.calls);
    expect(logged).toContain('alerts');
    expect(logged).not.toContain('u1');
  });

  it('still answers with a clean 500 when even queuing the retry fails (the database is down)', async () => {
    const { deps, store } = setup({ eraseFails: true });
    store.set = async () => {
      throw new Error('mongo down');
    };
    const r = await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' });
    expect(r).toMatchObject({ ok: false, httpStatus: 500 });
  });

  it('keeps the record and queues a retry when the sign-in deletion fails after the data is gone', async () => {
    const { deps, store } = setup({ signInFails: true });
    const r = await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' });
    expect(r).toMatchObject({ ok: false, httpStatus: 500 });
    expect(store.records.get('u1')?.status).toBe('pending_deletion');
    expect(deps.erase).toHaveBeenCalledTimes(1);
  });

  it('erases only the signed-in user, whatever else is in the store', async () => {
    const { deps, order } = setup({ records: [pending('someone-else', NOW)] });
    await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' });
    expect(order).toEqual(['address:u1', 'erase:u1', 'signin:u1', 'mail:deleted']);
  });
});

describe('self-hosted mode (no sign-in provider)', () => {
  it('offers only "delete now", which erases the data and has no sign-in to remove', async () => {
    const { deps, store } = setup({ hosted: false });
    expect(await applyAccountAction(deps, 'local', { action: 'deactivate' })).toMatchObject({ ok: false, httpStatus: 400 });
    expect(await applyAccountAction(deps, 'local', { action: 'schedule_deletion', confirm: 'DELETE' })).toMatchObject({ ok: false, httpStatus: 400 });
    expect(await applyAccountAction(deps, 'local', { action: 'delete_now', confirm: 'DELETE' })).toEqual({ ok: true, status: 'deleted', erased: 3 });
    expect(deps.deleteSignIn).not.toHaveBeenCalled();
    expect(store.records.size).toBe(0); // no sign-in, so no session to outlive it and no marker
  });
});

describe('purgeDueAccounts', () => {
  it('erases accounts whose grace period has passed and leaves the rest', async () => {
    const { deps, store, order } = setup({ records: [pending('due', new Date(NOW.getTime() - 1000)), pending('later', new Date(NOW.getTime() + 5 * DAY)), { userId: 'paused', status: 'deactivated', requestedAt: NOW, deleteAfter: null }] });
    const summary = await purgeDueAccounts(deps, 50);
    expect(summary).toEqual({ due: 1, purged: 1, failed: 0 });
    expect(order).toEqual(['address:due', 'erase:due', 'signin:due', 'mail:deleted']);
    // The erased account leaves the one-hour "being deleted" marker; the others are untouched.
    expect([...store.records.keys()].sort()).toEqual(['due', 'later', 'paused']);
    expect(store.records.get('due')?.forced).toBe(true);
  });

  it('locks the deletion before erasing, so a reactivation arriving mid-erase cannot cancel it', async () => {
    const { deps } = setup({ records: [pending('a', NOW)] });
    vi.mocked(deps.erase).mockImplementationOnce(async () => {
      const reactivated = await applyAccountAction(deps, 'a', { action: 'reactivate' });
      expect(reactivated.ok).toBe(false);
      return { collections: {}, total: 0 };
    });
    await purgeDueAccounts(deps, 50);
    expect(deps.erase).toHaveBeenCalledWith('a');
  });

  it('leaves a failed purge locked for the retry, not reactivatable', async () => {
    const { deps, store } = setup({ records: [pending('a', NOW)], eraseFails: true });
    expect(await purgeDueAccounts(deps, 50)).toEqual({ due: 1, purged: 0, failed: 1 });
    expect(store.records.get('a')?.forced).toBe(true);
  });

  it('locks a delete-now account before erasing it', async () => {
    const { deps, store } = setup();
    let lockedDuringErase: boolean | undefined;
    vi.mocked(deps.erase).mockImplementationOnce(async () => {
      lockedDuringErase = store.records.get('u1')?.forced;
      return { collections: {}, total: 0 };
    });
    await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' });
    expect(lockedDuringErase).toBe(true);
  });

  it('keeps a failed account for the next run and carries on with the others', async () => {
    const { deps, store } = setup({ records: [pending('a', NOW), pending('b', NOW)] });
    vi.mocked(deps.deleteSignIn).mockRejectedValueOnce(new Error('clerk down'));
    const summary = await purgeDueAccounts(deps, 50);
    expect(summary).toEqual({ due: 2, purged: 1, failed: 1 });
    expect(store.records.has('a')).toBe(true);
    expect(store.records.get('b')?.forced).toBe(true); // erased, marker left for the sweep
  });

  it('re-checks each account right before erasing it, so one who just reactivated is left alone', async () => {
    const { deps, store } = setup({ records: [pending('a', NOW), pending('b', NOW)] });
    const listed = [...store.records.values()];
    store.listPurgeDue = async () => listed;
    await store.clear('a'); // 'a' reactivates after the list was read
    const summary = await purgeDueAccounts(deps, 50);
    expect(summary).toEqual({ due: 2, purged: 1, failed: 0 });
    expect(deps.erase).toHaveBeenCalledTimes(1);
    expect(deps.erase).toHaveBeenCalledWith('b');
  });

  it('sweeps the "being deleted" marker an hour after a completed deletion, erasing anything a lingering session wrote', async () => {
    const { deps, store } = setup();
    await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' });
    expect(await purgeDueAccounts(deps, 50)).toEqual({ due: 0, purged: 0, failed: 0 }); // not due yet
    const later = { ...deps, now: () => new Date(NOW.getTime() + 61 * 60 * 1000) };
    expect(await purgeDueAccounts(later, 50)).toEqual({ due: 1, purged: 1, failed: 0 });
    expect(deps.erase).toHaveBeenCalledTimes(2); // once on delete, once on the sweep
    expect(store.records.has('u1')).toBe(false);
  });

  it('respects the batch limit', async () => {
    const { deps } = setup({ records: [pending('a', NOW), pending('b', NOW), pending('c', NOW)] });
    expect((await purgeDueAccounts(deps, 2)).due).toBe(2);
  });
});

describe('concurrent account changes', () => {
  /** The service reads `stale`, while the store already holds something newer. */
  const staleRead = (store: LifecycleStore, stale: AccountLifecycle | null) => {
    store.get = async () => stale;
  };
  const forced: AccountLifecycle = { userId: 'u1', status: 'pending_deletion', requestedAt: NOW, deleteAfter: NOW, forced: true };

  it('a reactivation cannot clear a deletion that started after it was read', async () => {
    const { deps, store } = setup({ records: [forced] });
    staleRead(store, { ...forced, forced: false });
    expect(await applyAccountAction(deps, 'u1', { action: 'reactivate' })).toMatchObject({ ok: false, httpStatus: 409 });
    expect(store.records.get('u1')).toEqual(forced);
  });

  it('a second schedule request cannot move the deletion date set by the first', async () => {
    const first = pending('u1', new Date(NOW.getTime() + 10 * DAY));
    const { deps, store } = setup({ records: [first] });
    staleRead(store, null);
    expect(await applyAccountAction(deps, 'u1', { action: 'schedule_deletion', confirm: 'DELETE' })).toMatchObject({ ok: false, httpStatus: 409 });
    expect(store.records.get('u1')).toEqual(first);
  });

  it('a deactivation cannot overwrite a forced deletion', async () => {
    const { deps, store } = setup({ records: [forced] });
    staleRead(store, null);
    expect(await applyAccountAction(deps, 'u1', { action: 'deactivate' })).toMatchObject({ ok: false, httpStatus: 409 });
    expect(store.records.get('u1')).toEqual(forced);
  });
});

describe('purge of accounts that keep failing', () => {
  const HOUR = 3_600_000;

  it('backs off a failed account so it cannot use up the batch', async () => {
    const { deps, store } = setup({ records: [pending('bad', NOW), pending('good', NOW)] });
    vi.mocked(deps.erase).mockImplementationOnce(async () => {
      throw new ErasureIncompleteError(['alerts']);
    });
    await purgeDueAccounts(deps, 1);
    expect(store.records.get('bad')).toMatchObject({ attempts: 1, nextAttemptAt: new Date(NOW.getTime() + HOUR) });
    expect(await purgeDueAccounts(deps, 1)).toEqual({ due: 1, purged: 1, failed: 0 });
    expect(deps.erase).toHaveBeenLastCalledWith('good');
  });

  it('doubles the wait up to a day, and never gives up', async () => {
    const { deps, store } = setup({ records: [{ ...pending('bad', NOW), attempts: 2 }], eraseFails: true });
    await purgeDueAccounts(deps, 5);
    expect(store.records.get('bad')).toMatchObject({ attempts: 3, nextAttemptAt: new Date(NOW.getTime() + 4 * HOUR) });
    store.records.set('bad', { ...pending('bad', NOW), attempts: 40 });
    await purgeDueAccounts(deps, 5);
    expect(store.records.get('bad')?.nextAttemptAt).toEqual(new Date(NOW.getTime() + 24 * HOUR));
  });

  it('stops starting new erasures once the time budget is spent', async () => {
    const { deps } = setup({ records: [pending('a', NOW), pending('b', NOW)] });
    let clock = NOW.getTime();
    vi.mocked(deps.erase).mockImplementation(async () => {
      clock += 100_000;
      return { collections: {}, total: 0 };
    });
    await purgeDueAccounts({ ...deps, now: () => new Date(clock) }, 5);
    expect(deps.erase).toHaveBeenCalledTimes(1);
  });
});

describe('account emails (#738)', () => {
  const soon = new Date(NOW.getTime() + 5 * DAY);
  const later = new Date(NOW.getTime() + 20 * DAY);

  it('emails the date when a deletion is scheduled, and again when it is cancelled', async () => {
    const { deps, mails } = setup();
    await applyAccountAction(deps, 'u1', { action: 'schedule_deletion', confirm: 'DELETE' });
    await applyAccountAction(deps, 'u1', { action: 'reactivate' });
    expect(mails).toEqual([
      { to: 'u1@example.com', notice: { kind: 'deletion_scheduled', deleteAfter: new Date(NOW.getTime() + 30 * DAY) } },
      { to: 'u1@example.com', notice: { kind: 'deletion_cancelled' } },
    ]);
  });

  it('says nothing for a deactivation or for reactivating one', async () => {
    const { deps, mails } = setup();
    await applyAccountAction(deps, 'u1', { action: 'deactivate' });
    await applyAccountAction(deps, 'u1', { action: 'reactivate' });
    expect(mails).toEqual([]);
  });

  it('reads the address before the sign-in is deleted and confirms only after it', async () => {
    const { deps, order, mails } = setup();
    await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' });
    expect(order).toEqual(['address:u1', 'erase:u1', 'signin:u1', 'mail:deleted']);
    expect(mails).toEqual([{ to: 'u1@example.com', notice: { kind: 'deleted' } }]);
  });

  it('does not confirm a deletion that did not finish', async () => {
    const { deps, mails } = setup({ signInFails: true });
    await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' });
    expect(mails).toEqual([]);
  });

  it('confirms a deletion completed by the purge job', async () => {
    const { deps, mails } = setup({ records: [pending('u1', new Date(NOW.getTime() - DAY))] });
    await purgeDueAccounts(deps, 10);
    expect(mails).toEqual([{ to: 'u1@example.com', notice: { kind: 'deleted' } }]);
  });

  it.each([
    ['there is no verified address', { noAddress: true }],
    ['the mail provider throws', { mailFails: true }],
  ])('still completes the action when %s', async (_name, opts) => {
    const { deps, store } = setup(opts);
    expect(await applyAccountAction(deps, 'u1', { action: 'schedule_deletion', confirm: 'DELETE' })).toMatchObject({ ok: true });
    expect(store.records.has('u1')).toBe(true);
    expect(await applyAccountAction(deps, 'u1', { action: 'delete_now', confirm: 'DELETE' })).toMatchObject({ ok: true, status: 'deleted' });
  });

  it('sends nothing on a self-hosted install', async () => {
    const { deps, order } = setup({ hosted: false });
    await applyAccountAction(deps, 'local', { action: 'delete_now', confirm: 'DELETE' });
    expect(order).toEqual(['erase:local']);
  });

  it('reminds once, only within 7 days of the date', async () => {
    const { deps, mails } = setup({ records: [pending('u1', soon), pending('u2', later), { ...pending('u3', soon), forced: true }] });
    expect(await sendDeletionReminders(deps, 10, NOW)).toBe(1);
    expect(await sendDeletionReminders(deps, 10, NOW)).toBe(0);
    expect(mails).toEqual([{ to: 'u1@example.com', notice: { kind: 'deletion_reminder', deleteAfter: soon } }]);
  });

  it('tries a reminder again next run when it could not be sent', async () => {
    const { deps } = setup({ records: [pending('u1', soon)], mailFails: true });
    expect(await sendDeletionReminders(deps, 10, NOW)).toBe(0);
    expect(await sendDeletionReminders(deps, 10, NOW)).toBe(0);
    expect(deps.mail.send).toHaveBeenCalledTimes(2);
  });

  it('starts no reminder once the run is out of time', async () => {
    const { deps, mails } = setup({ records: [pending('u1', soon)] });
    expect(await sendDeletionReminders(deps, 10, new Date(NOW.getTime() - 100_000))).toBe(0);
    expect(mails).toEqual([]);
  });
});
