import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
const getCachedInsights = vi.fn(async (_scope: string, keys: readonly string[], userId: string | null) => {
  const out = new Map<string, { content: string; model: string; generatedAt: Date }>();
  for (const key of keys) {
    const content = store.get(`${userId}|${key}`);
    if (content) out.set(key, { content, model: 'm', generatedAt: new Date('2026-12-16T00:00:00Z') });
  }
  return out;
});
vi.mock('@/lib/insights', () => ({
  getCachedInsights: (...a: [string, readonly string[], string | null]) => getCachedInsights(...a),
}));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: async () => undefined }));

const { getCachedIpoBriefs, ipoBriefCacheKey } = await import('./ipoBriefCache');

const at = (content: string) => ({ content, generatedAt: '2026-12-16T00:00:00.000Z' });

beforeEach(() => {
  store.clear();
  getCachedInsights.mockClear();
});

describe('ipoBriefCacheKey', () => {
  it('shares the guarded brief and keeps an unrestricted one per user', () => {
    expect(ipoBriefCacheKey('acme', null)).toEqual({ key: 'acme', userId: null });
    expect(ipoBriefCacheKey('acme', 'u1')).toEqual({ key: 'acme:unrestricted', userId: 'u1' });
  });
});

describe('getCachedIpoBriefs', () => {
  it('returns the stored brief per slug in a single batched query', async () => {
    store.set('null|a', '{"items":[]}');
    expect(await getCachedIpoBriefs(['a', 'b'], null)).toEqual({ a: at('{"items":[]}') });
    expect(getCachedInsights).toHaveBeenCalledTimes(1);
    expect(getCachedInsights).toHaveBeenCalledWith('ipo', ['a', 'b'], null);
  });
  it('prefers an unrestricted viewer\'s own brief and falls back to the shared one using two batched queries', async () => {
    store.set('null|a', 'shared-a');
    store.set('u1|a:unrestricted', 'own-a');
    store.set('null|b', 'shared-b');
    expect(await getCachedIpoBriefs(['a', 'b'], 'u1')).toEqual({ a: at('own-a'), b: at('shared-b') });
    expect(getCachedInsights).toHaveBeenCalledTimes(2);
  });
  it('skips querying for an empty slug list', async () => {
    expect(await getCachedIpoBriefs([], null)).toEqual({});
    expect(getCachedInsights).not.toHaveBeenCalled();
  });
  it('never reads another user\'s brief for a guarded viewer', async () => {
    store.set('u1|a:unrestricted', 'own-a');
    expect(await getCachedIpoBriefs(['a'], null)).toEqual({});
  });
  it('returns nothing, not an error, when the cache cannot be read', async () => {
    getCachedInsights.mockRejectedValueOnce(new Error('db down'));
    expect(await getCachedIpoBriefs(['a'], null)).toEqual({});
  });
});
