import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  listUserAiKeySecrets: vi.fn(),
  listUserAiKeys: vi.fn(),
  isHosted: vi.fn(() => true),
}));
vi.mock('@/lib/mongodb', () => ({ getDb: vi.fn() }));
vi.mock('@/lib/deployment-mode', () => ({ isHosted: h.isHosted }));
vi.mock('./keyVault', () => ({ listUserAiKeySecrets: h.listUserAiKeySecrets, listUserAiKeys: h.listUserAiKeys }));

import { getAvailableModelsForUser, resolveModelCandidates } from './modelRouter';

beforeEach(() => {
  h.isHosted.mockReturnValue(true);
  h.listUserAiKeySecrets.mockRejectedValue(new Error('db down'));
  h.listUserAiKeys.mockRejectedValue(new Error('db down'));
  vi.stubEnv('AI_PROVIDER', '');
  vi.stubEnv('AI_API_KEY', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('when the stored keys cannot be read (#753)', () => {
  it('fails instead of reporting that the user has no key', async () => {
    await expect(resolveModelCandidates('u1', { intent: 'quick_lookup' })).rejects.toThrow('db down');
    await expect(getAvailableModelsForUser('u1')).rejects.toThrow('db down');
  });

  it('still uses the environment key on a self-hosted install', async () => {
    h.isHosted.mockReturnValue(false);
    vi.stubEnv('AI_PROVIDER', 'gemini');
    vi.stubEnv('AI_API_KEY', 'test-key');
    expect((await resolveModelCandidates('local', { intent: 'quick_lookup' })).length).toBeGreaterThan(0);
    expect((await getAvailableModelsForUser('local')).hasKeys).toBe(true);
  });

  it('reports no key only when the list was read and is empty', async () => {
    h.listUserAiKeySecrets.mockResolvedValue([]);
    h.listUserAiKeys.mockResolvedValue([]);
    expect(await resolveModelCandidates('u1', { intent: 'quick_lookup' })).toEqual([]);
    expect((await getAvailableModelsForUser('u1')).hasKeys).toBe(false);
  });
});
