import { beforeEach, describe, expect, it, vi } from 'vitest';

const { purgeDueAccounts, realAccountDeps, sendDeletionReminders, log } = vi.hoisted(() => ({
  purgeDueAccounts: vi.fn(),
  realAccountDeps: vi.fn(),
  sendDeletionReminders: vi.fn(),
  log: vi.fn(),
}));
vi.mock('@/lib/account/reminders', () => ({ sendDeletionReminders }));
vi.mock('@/lib/account/service', () => ({ purgeDueAccounts }));
vi.mock('@/lib/account/deps', () => ({ realAccountDeps }));

import { GET, POST } from './route';

const SECRET = 'cron-secret-for-tests';
const req = (headers: Record<string, string> = {}) => new Request('http://localhost/api/cron/account-purge', { method: 'POST', headers });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CRON_SECRET', SECRET);
  realAccountDeps.mockReturnValue({ hosted: true, now: () => new Date(0), log });
  sendDeletionReminders.mockResolvedValue(1);
  purgeDueAccounts.mockResolvedValue({ due: 2, purged: 2, failed: 0 });
});

describe('POST /api/cron/account-purge', () => {
  it('401s without the bearer and erases nothing', async () => {
    expect((await POST(req())).status).toBe(401);
    expect((await POST(req({ authorization: 'Bearer wrong' }))).status).toBe(401);
    expect(purgeDueAccounts).not.toHaveBeenCalled();
  });

  it('503s when CRON_SECRET is not configured', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await POST(req({ authorization: `Bearer ${SECRET}` }))).status).toBe(503);
    expect(purgeDueAccounts).not.toHaveBeenCalled();
  });

  it('runs the purge with the bearer and returns counts only', async () => {
    const res = await POST(req({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { due: 2, purged: 2, failed: 0, reminded: 1 } });
    expect(purgeDueAccounts).toHaveBeenCalledWith(expect.objectContaining({ hosted: true }), expect.any(Number));
  });

  it('still reports the purge when the reminders fail', async () => {
    sendDeletionReminders.mockRejectedValue(new Error('down'));
    const res = await POST(req({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { purged: 2, reminded: 0 } });
    expect(log).toHaveBeenCalled();
  });

  it('does not accept GET as a way around the bearer check', async () => {
    const res = await GET(new Request('http://localhost/api/cron/account-purge'));
    expect(res.status).toBe(401);
  });
});
