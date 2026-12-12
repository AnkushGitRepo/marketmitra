import { describe, expect, it } from 'vitest';
import {
  accountActionSchema,
  CONFIRM_PHRASE,
  daysUntilDeletion,
  excludePausedFilter,
  deletionDate,
  GRACE_PERIOD_DAYS,
  isPaused,
  isPurgeDue,
  retryRecord,
  TOMBSTONE_MS,
  tombstoneRecord,
  nextState,
  type AccountLifecycle,
} from './lifecycle';

const NOW = new Date('2026-12-12T10:00:00.000Z');
const DAY = 86_400_000;

const deactivated: AccountLifecycle = { userId: 'u1', status: 'deactivated', requestedAt: NOW, deleteAfter: null };
const pending: AccountLifecycle = { userId: 'u1', status: 'pending_deletion', requestedAt: NOW, deleteAfter: new Date(NOW.getTime() + 30 * DAY) };

describe('deletionDate', () => {
  it('is exactly the grace period after the request', () => {
    expect(GRACE_PERIOD_DAYS).toBe(30);
    expect(deletionDate(NOW).getTime() - NOW.getTime()).toBe(30 * DAY);
  });
});

describe('nextState', () => {
  it('deactivates an active account, keeping everything and setting no deletion date', () => {
    const r = nextState(null, 'deactivate', 'u1', NOW);
    expect(r).toEqual({ kind: 'set', state: { userId: 'u1', status: 'deactivated', requestedAt: NOW, deleteAfter: null } });
  });

  it('schedules deletion from active or from deactivated, 30 days out', () => {
    for (const current of [null, deactivated]) {
      const r = nextState(current, 'schedule_deletion', 'u1', NOW);
      expect(r).toEqual({
        kind: 'set',
        state: { userId: 'u1', status: 'pending_deletion', requestedAt: NOW, deleteAfter: new Date(NOW.getTime() + 30 * DAY) },
      });
    }
  });

  it('reactivates a deactivated or pending account by clearing the record', () => {
    expect(nextState(deactivated, 'reactivate', 'u1', NOW)).toEqual({ kind: 'clear' });
    expect(nextState(pending, 'reactivate', 'u1', NOW)).toEqual({ kind: 'clear' });
  });

  it('erases immediately from any state', () => {
    for (const current of [null, deactivated, pending]) expect(nextState(current, 'delete_now', 'u1', NOW)).toEqual({ kind: 'erase' });
  });

  it('refuses a change that makes no sense and says why', () => {
    expect(nextState(null, 'reactivate', 'u1', NOW)).toMatchObject({ kind: 'reject' });
    expect(nextState(deactivated, 'deactivate', 'u1', NOW)).toMatchObject({ kind: 'reject' });
    expect(nextState(pending, 'schedule_deletion', 'u1', NOW)).toMatchObject({ kind: 'reject' });
    const r = nextState(pending, 'deactivate', 'u1', NOW);
    expect(r).toMatchObject({ kind: 'reject' });
    expect((r as { reason: string }).reason).toMatch(/reactivate/i);
  });

  it('never moves a pending deletion date earlier or later by repeating the request', () => {
    expect(nextState(pending, 'schedule_deletion', 'u1', new Date(NOW.getTime() + 5 * DAY))).toMatchObject({ kind: 'reject' });
  });
});

describe('isPaused', () => {
  it('is true for a deactivated or pending account and false for an active one', () => {
    expect(isPaused(null)).toBe(false);
    expect(isPaused(deactivated)).toBe(true);
    expect(isPaused(pending)).toBe(true);
  });
});

describe('isPurgeDue', () => {
  it('is due only for a pending deletion whose date has passed', () => {
    expect(isPurgeDue(pending, new Date(NOW.getTime() + 29 * DAY))).toBe(false);
    expect(isPurgeDue(pending, new Date(NOW.getTime() + 30 * DAY))).toBe(true);
    expect(isPurgeDue(pending, new Date(NOW.getTime() + 90 * DAY))).toBe(true);
    expect(isPurgeDue(deactivated, new Date(NOW.getTime() + 999 * DAY))).toBe(false); // a deactivation never expires
    expect(isPurgeDue(null, NOW)).toBe(false);
  });
});

describe('daysUntilDeletion', () => {
  it('rounds up so the last day still reads 1, and is null without a deletion date', () => {
    expect(daysUntilDeletion(pending, NOW)).toBe(30);
    expect(daysUntilDeletion(pending, new Date(NOW.getTime() + 29 * DAY + 3_600_000))).toBe(1);
    expect(daysUntilDeletion(pending, new Date(NOW.getTime() + 31 * DAY))).toBe(0);
    expect(daysUntilDeletion(deactivated, NOW)).toBeNull();
    expect(daysUntilDeletion(null, NOW)).toBeNull();
  });
});

describe('accountActionSchema', () => {
  it('accepts the two reversible actions without a confirmation', () => {
    expect(accountActionSchema.parse({ action: 'deactivate' })).toEqual({ action: 'deactivate' });
    expect(accountActionSchema.parse({ action: 'reactivate' })).toEqual({ action: 'reactivate' });
  });

  it('requires the typed phrase for both deletions, exactly', () => {
    expect(CONFIRM_PHRASE).toBe('DELETE');
    for (const action of ['schedule_deletion', 'delete_now'] as const) {
      expect(accountActionSchema.parse({ action, confirm: 'DELETE' })).toEqual({ action, confirm: 'DELETE' });
      expect(accountActionSchema.parse({ action, confirm: '  DELETE ' })).toEqual({ action, confirm: 'DELETE' });
      for (const confirm of ['delete', 'Delete', 'DELET', '', 'yes', undefined]) {
        expect(accountActionSchema.safeParse({ action, confirm }).success, `${action} / ${String(confirm)}`).toBe(false);
      }
    }
  });

  it('rejects unknown actions and unknown fields', () => {
    expect(accountActionSchema.safeParse({ action: 'wipe' }).success).toBe(false);
    expect(accountActionSchema.safeParse({ action: 'deactivate', confirm: 'DELETE' }).success).toBe(false);
    expect(accountActionSchema.safeParse({ action: 'delete_now', confirm: 'DELETE', userId: 'someone-else' }).success).toBe(false);
    expect(accountActionSchema.safeParse({}).success).toBe(false);
  });
});

describe('excludePausedFilter', () => {
  it('adds nothing to a query when nobody is paused', () => {
    expect(excludePausedFilter([])).toEqual({});
  });

  it('leaves exactly the paused users out', () => {
    expect(excludePausedFilter(['a', 'b'])).toEqual({ userId: { $nin: ['a', 'b'] } });
  });

  it('copies the list so a later change to it cannot alter a query already built', () => {
    const ids = ['a'];
    const filter = excludePausedFilter(ids);
    ids.push('b');
    expect(filter).toEqual({ userId: { $nin: ['a'] } });
  });
});

describe('a deletion in progress cannot be cancelled (#535 review)', () => {
  const inProgress = retryRecord('u1', NOW);

  it('a retry record is a forced pending deletion that is due immediately', () => {
    expect(inProgress).toEqual({ userId: 'u1', status: 'pending_deletion', requestedAt: NOW, deleteAfter: NOW, forced: true });
    expect(isPurgeDue(inProgress, NOW)).toBe(true);
  });

  it('a tombstone is forced and due one hour later, so a lingering session cannot recreate data', () => {
    const t = tombstoneRecord('u1', NOW);
    expect(t).toMatchObject({ status: 'pending_deletion', forced: true });
    expect(t.deleteAfter!.getTime() - NOW.getTime()).toBe(TOMBSTONE_MS);
    expect(TOMBSTONE_MS).toBe(3_600_000);
    expect(isPurgeDue(t, NOW)).toBe(false);
    expect(isPurgeDue(t, new Date(NOW.getTime() + TOMBSTONE_MS))).toBe(true);
  });

  it('refuses to reactivate, deactivate or reschedule it, and says why', () => {
    for (const action of ['reactivate', 'deactivate', 'schedule_deletion'] as const) {
      const r = nextState(inProgress, action, 'u1', NOW);
      expect(r, action).toMatchObject({ kind: 'reject' });
      expect((r as { reason: string }).reason).toMatch(/cannot be cancelled/i);
    }
  });

  it('still lets the user press delete now, to finish it', () => {
    expect(nextState(inProgress, 'delete_now', 'u1', NOW)).toEqual({ kind: 'erase' });
  });
});
