import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountLifecycle } from '@/lib/account/lifecycle';
import type { AccountDeps } from '@/lib/account/service';

const { getCurrentUserId, realAccountDeps, has } = vi.hoisted(() => ({
  has: vi.fn<(params: unknown) => boolean>(),
  getCurrentUserId: vi.fn<(opts?: unknown) => Promise<string | null>>(),
  realAccountDeps: vi.fn<() => AccountDeps>(),
}));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId }));
vi.mock('@/lib/account/deps', () => ({ realAccountDeps }));
// The response has the shape `useReverification` looks for (Clerk's `reverificationError`).
vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ has }),
  reverificationErrorResponse: (level: unknown) =>
    Response.json({ clerk_error: { type: 'forbidden', reason: 'reverification-error', metadata: { reverification: level } } }, { status: 403 }),
}));

import { GET, POST } from './route';

const NOW = new Date('2026-12-12T10:00:00.000Z');

function setup(hosted = true) {
  const records = new Map<string, AccountLifecycle>();
  const erased: string[] = [];
  const deps: AccountDeps = {
    hosted,
    now: () => NOW,
    store: {
      get: async (id) => records.get(id) ?? null,
      set: async (s) => void records.set(s.userId, s),
      clear: async (id) => void records.delete(id),
      replaceIfUnchanged: async (_previous, next) => {
        records.set(next.userId, next);
        return true;
      },
      cancel: async (id) => records.delete(id),
      recordPurgeFailure: async () => undefined,
      listPurgeDue: async () => [],
      claimForPurge: async () => false,
      listReminderDue: async () => [],
      claimReminder: async () => false,
      releaseReminder: async () => undefined,
    },
    erase: async (id) => {
      erased.push(`data:${id}`);
      return { collections: {}, total: 5 };
    },
    deleteSignIn: async (id) => void erased.push(`signin:${id}`),
    mail: { recipient: async () => null, send: async () => false },
    log: async () => undefined,
  };
  realAccountDeps.mockReturnValue(deps);
  return { records, erased };
}

const post = (body: unknown) =>
  new Request('http://localhost/api/settings/account', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUserId.mockResolvedValue('user_a');
  has.mockReturnValue(true);
});

describe('GET /api/settings/account', () => {
  it('401s when signed out', async () => {
    setup();
    getCurrentUserId.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
  });

  it('never accepts a personal access token (allowPat: false)', async () => {
    setup();
    await GET();
    expect(getCurrentUserId).toHaveBeenCalledWith({ allowPat: false });
  });

  it('returns the status of the signed-in user, uncached', async () => {
    const { records } = setup();
    records.set('user_a', { userId: 'user_a', status: 'deactivated', requestedAt: NOW, deleteAfter: null });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ success: true, data: { status: 'deactivated', hosted: true, locked: false, daysUntilDeletion: null, deleteAfter: null } });
  });
});

describe('POST /api/settings/account', () => {
  it('401s when signed out and does nothing', async () => {
    const { erased } = setup();
    getCurrentUserId.mockResolvedValue(null);
    expect((await POST(post({ action: 'delete_now', confirm: 'DELETE' }))).status).toBe(401);
    expect(erased).toEqual([]);
  });

  it('never accepts a personal access token (allowPat: false)', async () => {
    setup();
    await POST(post({ action: 'deactivate' }));
    expect(getCurrentUserId).toHaveBeenCalledWith({ allowPat: false });
  });

  it.each([
    ['invalid JSON', '{nope'],
    ['an unknown action', { action: 'wipe' }],
    ['a deletion without the phrase', { action: 'delete_now' }],
    ['a deletion with the wrong phrase', { action: 'delete_now', confirm: 'delete' }],
    ['a scheduled deletion without the phrase', { action: 'schedule_deletion' }],
    ['a body that names another user', { action: 'delete_now', confirm: 'DELETE', userId: 'user_b' }],
  ])('400s %s and erases nothing', async (_label, body) => {
    const { erased, records } = setup();
    const res = await POST(post(body));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { success: boolean }).success).toBe(false);
    expect(erased).toEqual([]);
    expect(records.size).toBe(0);
  });

  it('deactivates the signed-in user', async () => {
    const { records, erased } = setup();
    const res = await POST(post({ action: 'deactivate' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, data: { status: 'deactivated' } });
    expect(records.get('user_a')?.status).toBe('deactivated');
    expect(erased).toEqual([]);
  });

  it('schedules deletion with the phrase, without erasing yet', async () => {
    const { records, erased } = setup();
    const res = await POST(post({ action: 'schedule_deletion', confirm: 'DELETE' }));
    expect(await res.json()).toMatchObject({ success: true, data: { status: 'pending_deletion', daysUntilDeletion: 30 } });
    expect(records.get('user_a')?.status).toBe('pending_deletion');
    expect(erased).toEqual([]);
  });

  it('deletes now: only the session user\'s data and sign-in, in that order', async () => {
    const { erased } = setup();
    const res = await POST(post({ action: 'delete_now', confirm: 'DELETE' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { status: 'deleted', erased: 5 } });
    expect(erased).toEqual(['data:user_a', 'signin:user_a']);
  });

  it('409s a change that does not apply', async () => {
    setup();
    const res = await POST(post({ action: 'reactivate' }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/already active/i);
  });

  it('on self-hosted, offers only delete now', async () => {
    setup(false);
    expect((await POST(post({ action: 'deactivate' }))).status).toBe(400);
    expect((await POST(post({ action: 'delete_now', confirm: 'DELETE' }))).status).toBe(200);
  });
});

describe('deleting needs a recent sign-in (ADR 0121)', () => {
  const deletions = [
    { action: 'delete_now', confirm: 'DELETE' },
    { action: 'schedule_deletion', confirm: 'DELETE' },
  ];

  it.each(deletions)('asks to re-verify before $action and changes nothing', async (body) => {
    const { erased, records } = setup();
    has.mockReturnValue(false);
    const res = await POST(post(body));
    expect(res.status).toBe(403);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ clerk_error: { reason: 'reverification-error' } });
    expect(has).toHaveBeenCalledWith({ reverification: 'strict' });
    expect(erased).toEqual([]);
    expect(records.size).toBe(0);
  });

  it.each(['deactivate', 'reactivate'])('does not ask for %s, which can be undone', async (action) => {
    setup();
    has.mockReturnValue(false);
    expect((await POST(post({ action }))).status).not.toBe(403);
    expect(has).not.toHaveBeenCalled();
  });

  it('does not ask on self-hosted, which has no sign-in', async () => {
    const { erased } = setup(false);
    has.mockReturnValue(false);
    expect((await POST(post({ action: 'delete_now', confirm: 'DELETE' }))).status).toBe(200);
    expect(erased).toContain('data:user_a');
    expect(has).not.toHaveBeenCalled();
  });
});
