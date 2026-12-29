import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getCurrentUserId, isAdminUser, revalidateTag, logEvent } = vi.hoisted(() => ({
  getCurrentUserId: vi.fn<(opts?: unknown) => Promise<string | null>>(),
  isAdminUser: vi.fn<(id: string | null) => boolean>(),
  revalidateTag: vi.fn(),
  logEvent: vi.fn<(e: unknown) => Promise<void>>(),
}));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId }));
vi.mock('@/lib/auth/admin', () => ({ isAdminUser }));
vi.mock('next/cache', () => ({ revalidateTag }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent }));

import { POST } from './route';

const SECRET = 'test-cron-secret-value';

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/system/revalidate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CRON_SECRET', SECRET);
  getCurrentUserId.mockResolvedValue('admin-1');
  isAdminUser.mockReturnValue(true);
  logEvent.mockResolvedValue(undefined);
});

describe('POST /api/system/revalidate: who may call it', () => {
  it('401s a signed-out caller and clears nothing', async () => {
    getCurrentUserId.mockResolvedValue(null);
    const res = await POST(post({ symbol: 'TCS' }));
    expect(res.status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it('403s a signed-in non-admin and clears nothing', async () => {
    isAdminUser.mockReturnValue(false);
    const res = await POST(post({ symbol: 'TCS' }));
    expect(res.status).toBe(403);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it('never lets a personal access token act as the session (allowPat: false)', async () => {
    await POST(post({ symbol: 'TCS' }));
    expect(getCurrentUserId).toHaveBeenCalledWith({ allowPat: false });
  });

  it('401s a wrong bearer without falling back to the session', async () => {
    const res = await POST(post({ symbol: 'TCS' }, { authorization: 'Bearer nope' }));
    expect(res.status).toBe(401);
    expect(getCurrentUserId).not.toHaveBeenCalled();
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it('503s a bearer call when CRON_SECRET is not configured', async () => {
    vi.stubEnv('CRON_SECRET', '');
    const res = await POST(post({ symbol: 'TCS' }, { authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(503);
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});

describe('POST /api/system/revalidate: validation', () => {
  it.each([
    ['invalid JSON', '{not json'],
    ['an empty body', '{}'],
    ['both fields', { symbol: 'TCS', tag: 'ipos' }],
    ['an unknown tag', { tag: 'everything' }],
    ['a bad symbol', { symbol: 'T C S' }],
    ['an extra field', { symbol: 'TCS', path: '/x' }],
  ])('400s %s and clears nothing', async (_label, body) => {
    const res = await POST(post(body));
    expect(res.status).toBe(400);
    const json = (await res.json()) as { success: boolean; error: string };
    expect(json.success).toBe(false);
    expect(json.error.length).toBeGreaterThan(0);
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});

describe('POST /api/system/revalidate: clearing', () => {
  it('expires one symbol immediately for an admin and logs it', async () => {
    const res = await POST(post({ symbol: ' tcs ' }));
    expect(res.status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledTimes(1);
    expect(revalidateTag).toHaveBeenCalledWith('fundamentals:TCS', { expire: 0 });
    expect(await res.json()).toMatchObject({ success: true, data: { cleared: ['fundamentals:TCS'] } });
    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'info', source: 'system:revalidate', meta: { tags: ['fundamentals:TCS'], by: 'admin-1' } })
    );
  });

  it('expires a named tag for the cron bearer, recorded as cron', async () => {
    const res = await POST(post({ tag: 'ipos' }, { authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledWith('ipos', { expire: 0 });
    expect(getCurrentUserId).not.toHaveBeenCalled();
    expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ meta: { tags: ['ipos'], by: 'cron' } }));
  });

  it('still reports success when the event log is unreachable', async () => {
    logEvent.mockRejectedValue(new Error('mongo down'));
    const res = await POST(post({ symbol: 'TCS' }));
    expect(res.status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledWith('fundamentals:TCS', { expire: 0 });
  });

  it('tells the caller what it did not clear', async () => {
    const json = (await (await POST(post({ symbol: 'TCS' }))).json()) as { data: { note: string } };
    expect(json.data.note).toMatch(/data service/i);
  });
});
