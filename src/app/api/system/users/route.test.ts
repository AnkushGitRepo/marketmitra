import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersonRow } from '@/lib/admin/userReport';

const getCurrentUserId = vi.fn();
const isAdminUser = vi.fn();
const isHosted = vi.fn();
const loadUserReport = vi.fn();
const logEvent = vi.fn();
vi.mock('@/lib/system/eventLog', () => ({ logEvent: (e: unknown) => logEvent(e) }));
vi.mock('@/lib/system/adminAudit', () => ({ recordAdminAction: async () => undefined }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: (o: unknown) => getCurrentUserId(o) }));
vi.mock('@/lib/auth/admin', () => ({ isAdminUser: (id: string) => isAdminUser(id) }));
vi.mock('@/lib/deployment-mode', () => ({ isHosted: () => isHosted() }));
vi.mock('@/lib/admin/userStatsLoad', () => ({ loadUserReport: (o: unknown) => loadUserReport(o) }));

const { GET } = await import('./route');
const get = (query = '') => GET(new Request(`http://x/api/system/users${query}`));

const person = (id: string, name: string): PersonRow => ({
  id,
  name,
  email: `${id}@example.com`,
  joinedAt: '2026-12-01T00:00:00.000Z',
  lastActiveAt: null,
  status: 'active',
  hasKey: true,
  providers: ['gemini'],
  aiCalls7d: 3,
  counts: { holdings: 2, watchlists: 1, alerts: 0, mitra: 5, notes: 0, analysts: 0, tokens: 0 },
});

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUserId.mockResolvedValue('user_1');
  isAdminUser.mockReturnValue(true);
  isHosted.mockReturnValue(true);
  loadUserReport.mockResolvedValue({ asOf: '2026-12-24T00:00:00.000Z', people: [person('u1', 'Ann'), person('u2', '=cmd()')] });
});

describe('/api/system/users', () => {
  it('is for a signed-in admin only, never an access token', async () => {
    getCurrentUserId.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect(getCurrentUserId).toHaveBeenCalledWith({ allowPat: false });
    getCurrentUserId.mockResolvedValue('user_2');
    isAdminUser.mockReturnValue(false);
    expect((await get()).status).toBe(403);
    expect(loadUserReport).not.toHaveBeenCalled();
  });

  it('says it does not apply on a self-hosted install, without reading anything', async () => {
    isHosted.mockReturnValue(false);
    expect((await get()).status).toBe(404);
    expect(loadUserReport).not.toHaveBeenCalled();
  });

  it('returns the report, and only skips the cache when asked', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
    expect(loadUserReport).toHaveBeenLastCalledWith({ refresh: false });
    await get('?refresh=1');
    expect(loadUserReport).toHaveBeenLastCalledWith({ refresh: true });
  });

  it('downloads every person as a CSV that cannot run as a formula', async () => {
    const res = await get('?format=csv');
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="marketmitra-users-2026-12-24.csv"');
    const text = await res.text();
    expect(text).toContain('u1@example.com');
    expect(text).toContain(`'=cmd()`);
  });

  it('records who exported the people table, and not for an ordinary view (#733)', async () => {
    await get();
    expect(logEvent).not.toHaveBeenCalled();
    await get('?format=csv');
    expect(logEvent).toHaveBeenCalledWith({ level: 'info', source: 'system:users', message: 'Exported the people table as CSV', meta: { by: 'user_1', rows: 2 } });
  });

  it('answers a failure plainly, without internals', async () => {
    loadUserReport.mockRejectedValue(new Error('clerk exploded: secret detail'));
    const res = await get();
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain('secret detail');
  });
});
