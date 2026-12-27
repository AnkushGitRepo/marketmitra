import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetCurrentUserId = vi.fn();
const mockIsHosted = vi.fn<() => boolean>();
const mockRevokeToken = vi.fn();
const mockLogEvent = vi.fn();

vi.mock('@/lib/currentUserId', () => ({
  getCurrentUserId: (opts: unknown) => mockGetCurrentUserId(opts),
}));

vi.mock('@/lib/deployment-mode', () => ({
  isHosted: () => mockIsHosted(),
}));

vi.mock('@/lib/tokens/store', () => ({
  revokeToken: (userId: string, id: string) => mockRevokeToken(userId, id),
}));

vi.mock('@/lib/system/eventLog', () => ({
  logEvent: (entry: unknown) => mockLogEvent(entry),
}));

import { DELETE } from './route';

function callDelete(id: string) {
  return DELETE(new Request(`http://localhost/api/settings/tokens/${id}`, { method: 'DELETE' }), {
    params: Promise.resolve({ id }),
  });
}

describe('DELETE /api/settings/tokens/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCurrentUserId.mockResolvedValue('user_1');
    mockIsHosted.mockReturnValue(true);
    mockRevokeToken.mockResolvedValue(true);
    mockLogEvent.mockResolvedValue(undefined);
  });

  it('returns 401 when unauthenticated', async () => {
    mockGetCurrentUserId.mockResolvedValue(null);
    const res = await callDelete('tok_1');
    expect(res.status).toBe(401);
    expect(mockGetCurrentUserId).toHaveBeenCalledWith({ allowPat: false });
  });

  it('returns 400 in self-host mode', async () => {
    mockIsHosted.mockReturnValue(false);
    const res = await callDelete('tok_1');
    expect(res.status).toBe(400);
    expect(mockRevokeToken).not.toHaveBeenCalled();
  });

  it('returns 404 when token is not found', async () => {
    mockRevokeToken.mockResolvedValue(false);
    const res = await callDelete('missing');
    expect(res.status).toBe(404);
  });

  it('returns 200 when token is revoked', async () => {
    const res = await callDelete('tok_1');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { id: 'tok_1', revoked: true } });
    expect(mockRevokeToken).toHaveBeenCalledWith('user_1', 'tok_1');
  });

  it('logs the error and returns 500 when revoke throws', async () => {
    mockRevokeToken.mockRejectedValue(new Error('mongo down'));
    const res = await callDelete('tok_1');
    expect(res.status).toBe(500);
    expect(mockLogEvent).toHaveBeenCalledTimes(1);
  });
});
