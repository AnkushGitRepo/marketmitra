import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetCurrentUserId = vi.fn();
const mockCountUnreadNotifications = vi.fn();
const mockListNotifications = vi.fn();

vi.mock('@/lib/currentUserId', () => ({
  getCurrentUserId: (opts: unknown) => mockGetCurrentUserId(opts),
}));

vi.mock('@/lib/notifications/store', () => ({
  countUnreadNotifications: (userId: string) => mockCountUnreadNotifications(userId),
  listNotifications: (userId: string, limit: number) => mockListNotifications(userId, limit),
}));

import { GET } from './route';

describe('GET /api/notifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCurrentUserId.mockResolvedValue('user_1');
    mockCountUnreadNotifications.mockResolvedValue(4);
    mockListNotifications.mockResolvedValue({ items: [{ id: 'n1', title: 'Alert' }], unread: 1 });
  });

  it('returns 401 when unauthenticated', async () => {
    mockGetCurrentUserId.mockResolvedValue(null);
    const res = await GET(new Request('http://localhost/api/notifications'));
    expect(res.status).toBe(401);
    expect(mockGetCurrentUserId).toHaveBeenCalledWith({ allowPat: true });
  });

  it('returns only the unread count when countOnly=1', async () => {
    const res = await GET(new Request('http://localhost/api/notifications?countOnly=1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: [], meta: { unread: 4 } });
    expect(mockCountUnreadNotifications).toHaveBeenCalledWith('user_1');
    expect(mockListNotifications).not.toHaveBeenCalled();
  });

  it('uses the default limit of 50 and returns items with unread metadata', async () => {
    const res = await GET(new Request('http://localhost/api/notifications'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      data: [{ id: 'n1', title: 'Alert' }],
      meta: { unread: 1 },
    });
    expect(mockListNotifications).toHaveBeenCalledWith('user_1', 50);
  });

  it('respects a valid limit and falls back to 50 for out-of-range values', async () => {
    await GET(new Request('http://localhost/api/notifications?limit=20'));
    expect(mockListNotifications).toHaveBeenLastCalledWith('user_1', 20);

    await GET(new Request('http://localhost/api/notifications?limit=500'));
    expect(mockListNotifications).toHaveBeenLastCalledWith('user_1', 50);
  });
});
