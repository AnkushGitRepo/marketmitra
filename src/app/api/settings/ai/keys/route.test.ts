import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserAiKeySecret, UserAiKeyView } from '@/lib/ai/keyVault';

const getCurrentUserId = vi.fn<() => Promise<string | null>>();
const isEncKeyConfigured = vi.fn<() => boolean>();
const validateAiKey = vi.fn();
const listUserAiKeys = vi.fn<() => Promise<UserAiKeyView[]>>();
const addUserAiKey = vi.fn();
const reorderUserAiKeys = vi.fn();
const updateUserAiKey = vi.fn();
const removeUserAiKey = vi.fn();
const getUserAiKeySecretById = vi.fn<() => Promise<UserAiKeySecret | null>>();
const findUserAiKey = vi.fn();
const markKeyHealthy = vi.fn();
const markKeyInvalid = vi.fn();

vi.mock('@/lib/rateLimit', () => ({ withRateLimit: (fn: unknown) => fn }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId }));
vi.mock('@/lib/crypto', () => ({ isEncKeyConfigured }));
vi.mock('@/lib/ai/generate', () => ({ validateAiKey }));
vi.mock('@/lib/ai/keyVault', () => ({
  MAX_KEY_LABEL_LENGTH: 60,
  MAX_KEYS_PER_USER: 25,
  listUserAiKeys,
  addUserAiKey,
  reorderUserAiKeys,
  updateUserAiKey,
  removeUserAiKey,
  getUserAiKeySecretById,
  findUserAiKey,
  markKeyHealthy,
  markKeyInvalid,
}));

const { GET, POST, PATCH } = await import('./route');
const { PATCH: PATCH_ID, DELETE: DELETE_ID } = await import('./[id]/route');
const { POST: TEST_ID } = await import('./[id]/test/route');

const sampleView: UserAiKeyView = {
  id: '675600000000000000000001',
  provider: 'gemini',
  label: 'Gemini Primary',
  maskedKey: 'AIza••••9xQ2',
  model: 'gemini-3.8-flash',
  priority: 1,
  isEnabled: true,
  status: 'active',
  cooldownUntil: null,
  lastError: null,
  requestCountToday: 0,
  lastUsedAt: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUserId.mockResolvedValue('u1');
  isEncKeyConfigured.mockReturnValue(true);
  validateAiKey.mockResolvedValue({ ok: true });
  listUserAiKeys.mockResolvedValue([sampleView]);
  addUserAiKey.mockResolvedValue(sampleView);
  reorderUserAiKeys.mockResolvedValue([sampleView]);
  updateUserAiKey.mockResolvedValue(sampleView);
  removeUserAiKey.mockResolvedValue(true);
  markKeyHealthy.mockResolvedValue(undefined);
  markKeyInvalid.mockResolvedValue(undefined);
});

describe('/api/settings/ai/keys', () => {
  it('GET requires authentication', async () => {
    getCurrentUserId.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('GET returns masked views and encConfigured flag', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data).toEqual([sampleView]);
    expect(json.meta).toEqual({ encConfigured: true });
  });

  it('POST validates key live before adding and returns 201', async () => {
    const req = new Request('http://localhost/api/settings/ai/keys', {
      method: 'POST',
      body: JSON.stringify({ provider: 'gemini', label: 'Gemini Primary', apiKey: 'AIzaSyTest123456' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(201);
    expect(validateAiKey).toHaveBeenCalledWith({
      provider: 'gemini',
      apiKey: 'AIzaSyTest123456',
      model: null,
    });
    expect(addUserAiKey).toHaveBeenCalled();
  });

  it('POST returns 400 when provider rejects the key', async () => {
    validateAiKey.mockResolvedValue({ ok: false, error: 'Invalid key' });
    const req = new Request('http://localhost/api/settings/ai/keys', {
      method: 'POST',
      body: JSON.stringify({ provider: 'gemini', apiKey: 'AIzaSyBadKey1234' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(addUserAiKey).not.toHaveBeenCalled();
  });

  it('POST returns 503 when SETTINGS_ENC_KEY is missing', async () => {
    isEncKeyConfigured.mockReturnValue(false);
    const req = new Request('http://localhost/api/settings/ai/keys', {
      method: 'POST',
      body: JSON.stringify({ provider: 'gemini', apiKey: 'AIzaSyTest123456' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(503);
  });

  it('PATCH reorders key priorities', async () => {
    const req = new Request('http://localhost/api/settings/ai/keys', {
      method: 'PATCH',
      body: JSON.stringify({ orderedIds: [sampleView.id] }),
    });
    const res = await PATCH(req);
    expect(res.status).toBe(200);
    expect(reorderUserAiKeys).toHaveBeenCalledWith('u1', [sampleView.id]);
  });

  it('PATCH [id] updates metadata and DELETE [id] removes key', async () => {
    const ctx = { params: Promise.resolve({ id: sampleView.id }) };
    const patchRes = await PATCH_ID(
      new Request(`http://localhost/api/settings/ai/keys/${sampleView.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ label: 'Backup Key', isEnabled: false }),
      }),
      ctx
    );
    expect(patchRes.status).toBe(200);
    expect(updateUserAiKey).toHaveBeenCalledWith('u1', sampleView.id, { label: 'Backup Key', isEnabled: false });

    const delRes = await DELETE_ID(new Request(`http://localhost/api/settings/ai/keys/${sampleView.id}`, { method: 'DELETE' }), ctx);
    expect(delRes.status).toBe(200);
    expect(removeUserAiKey).toHaveBeenCalledWith('u1', sampleView.id);
  });

  it('POST [id]/test marks key invalid on 401/rejected errors', async () => {
    getUserAiKeySecretById.mockResolvedValue({
      id: sampleView.id,
      provider: 'gemini',
      label: 'Gemini Primary',
      apiKey: 'AIzaSyTest123456',
      model: null,
      priority: 1,
      isEnabled: true,
      status: 'active',
      cooldownUntil: null,
      lastError: null,
      requestCountToday: 0,
      lastUsedAt: null,
    });
    validateAiKey.mockResolvedValue({ ok: false, error: 'That API key was rejected (HTTP 401)' });

    const res = await TEST_ID(new Request(`http://localhost/api/settings/ai/keys/${sampleView.id}/test`, { method: 'POST' }), {
      params: Promise.resolve({ id: sampleView.id }),
    });
    expect(res.status).toBe(400);
    expect(markKeyInvalid).toHaveBeenCalledWith('u1', sampleView.id);
  });

  it('PATCH [id] can replace a key that can no longer be decrypted', async () => {
    findUserAiKey.mockResolvedValue({ provider: 'gemini', model: null });
    getUserAiKeySecretById.mockResolvedValue(null);
    validateAiKey.mockResolvedValue({ ok: true });
    updateUserAiKey.mockResolvedValue(sampleView);
    const res = await PATCH_ID(
      new Request(`http://localhost/api/settings/ai/keys/${sampleView.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ apiKey: 'AIzaSyReplacement1' }),
      }),
      { params: Promise.resolve({ id: sampleView.id }) }
    );
    expect(res.status).toBe(200);
  });

  it('POST [id]/test says to re-enter a key that cannot be decrypted', async () => {
    findUserAiKey.mockResolvedValue({ provider: 'gemini', model: null });
    getUserAiKeySecretById.mockResolvedValue(null);
    const res = await TEST_ID(new Request(`http://localhost/api/settings/ai/keys/${sampleView.id}/test`, { method: 'POST' }), {
      params: Promise.resolve({ id: sampleView.id }),
    });
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: expect.stringMatching(/enter it again/) });
  });
});
