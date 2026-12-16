import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCurrentUserId = vi.fn();
const isAdminUser = vi.fn();
const updateControls = vi.fn();
const buildCostReport = vi.fn();
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: (o: unknown) => getCurrentUserId(o) }));
vi.mock('@/lib/auth/admin', () => ({ isAdminUser: (id: string) => isAdminUser(id) }));
vi.mock('@/lib/costs/report', () => ({ buildCostReport: () => buildCostReport() }));
vi.mock('@/lib/costs/controls', async (original) => ({
  ...(await original<typeof import('@/lib/costs/controls')>()),
  updateControls: (p: unknown) => updateControls(p),
}));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: vi.fn() }));

const { GET, PATCH } = await import('./route');
const patch = (body: unknown) => PATCH(new Request('http://x/api/system/costs', { method: 'PATCH', body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUserId.mockResolvedValue('user_1');
  isAdminUser.mockReturnValue(true);
  updateControls.mockResolvedValue({});
  buildCostReport.mockResolvedValue({});
});

describe('/api/system/costs', () => {
  it('is for the signed-in operator only, never a token', async () => {
    getCurrentUserId.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect(getCurrentUserId).toHaveBeenCalledWith({ allowPat: false });
    getCurrentUserId.mockResolvedValue('user_2');
    isAdminUser.mockReturnValue(false);
    expect((await patch({ stopped: { emails: true } })).status).toBe(403);
    expect(updateControls).not.toHaveBeenCalled();
  });

  it('saves a valid change and rejects anything else', async () => {
    expect((await patch({ stopped: { emails: true } })).status).toBe(200);
    expect(updateControls).toHaveBeenCalledWith({ stopped: { emails: true } });
    expect((await patch({ limits: { emails: -1 } })).status).toBe(422);
    expect((await patch({ other: true })).status).toBe(422);
  });
});
