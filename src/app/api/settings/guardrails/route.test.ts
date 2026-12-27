import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetCurrentUserId = vi.fn();
const mockGetAutoGuardrailsEnabled = vi.fn();
const mockSetAutoGuardrailsEnabled = vi.fn();

vi.mock('@/lib/currentUserId', () => ({
  getCurrentUserId: (opts: unknown) => mockGetCurrentUserId(opts),
}));

vi.mock('@/lib/userSettings', () => ({
  getAutoGuardrailsEnabled: (userId: string) => mockGetAutoGuardrailsEnabled(userId),
  setAutoGuardrailsEnabled: (userId: string, enabled: boolean) => mockSetAutoGuardrailsEnabled(userId, enabled),
}));

import { GET, PUT } from './route';

describe('/api/settings/guardrails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCurrentUserId.mockResolvedValue('user_1');
    mockGetAutoGuardrailsEnabled.mockResolvedValue(false);
    mockSetAutoGuardrailsEnabled.mockResolvedValue(undefined);
  });

  it('returns 401 when unauthenticated', async () => {
    mockGetCurrentUserId.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await PUT(new Request('http://localhost/api/settings/guardrails', { method: 'PUT', body: '{}' }))).status).toBe(401);
  });

  it('returns the stored boolean on GET', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { enabled: false } });
  });

  it('returns 503 on GET when reading the database fails instead of defaulting to true', async () => {
    mockGetAutoGuardrailsEnabled.mockRejectedValue(new Error('db down'));
    const res = await GET();
    expect(res.status).toBe(503);
    expect((await res.json()).success).toBe(false);
  });

  it('returns 422 on PUT with invalid payload', async () => {
    const res = await PUT(new Request('http://localhost/api/settings/guardrails', { method: 'PUT', body: JSON.stringify({ enabled: 'yes' }) }));
    expect(res.status).toBe(422);
    expect(mockSetAutoGuardrailsEnabled).not.toHaveBeenCalled();
  });

  it('saves and returns the new value on valid PUT', async () => {
    const res = await PUT(new Request('http://localhost/api/settings/guardrails', { method: 'PUT', body: JSON.stringify({ enabled: false }) }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { enabled: false } });
    expect(mockSetAutoGuardrailsEnabled).toHaveBeenCalledWith('user_1', false);
  });
});
