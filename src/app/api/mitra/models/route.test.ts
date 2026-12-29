import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCurrentUserId = vi.fn();
const getAvailableModelsForUser = vi.fn();

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId }));
vi.mock('@/lib/ai/modelRouter', () => ({ getAvailableModelsForUser }));

const { GET } = await import('./route');

describe('GET /api/mitra/models', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getCurrentUserId.mockResolvedValue('u1');
    getAvailableModelsForUser.mockResolvedValue({ hasKeys: true, groups: [] });
  });

  it('returns 401 when unauthenticated', async () => {
    getCurrentUserId.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('answers in the usual envelope when the keys cannot be read (#753)', async () => {
    getAvailableModelsForUser.mockRejectedValue(new Error('db down'));
    const res = await GET();
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ success: false, error: 'Could not load your models. Please try again.' });
  });

  it('returns available model groups for the signed-in user', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ success: true, data: { hasKeys: true, groups: [] } });
  });
});
