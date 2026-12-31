import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  getCurrentUserId: vi.fn<(...args: unknown[]) => Promise<string | null>>(),
  getCoverage: vi.fn(),
  coverHoldings: vi.fn(),
  logEvent: vi.fn(async () => undefined),
}));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: m.getCurrentUserId }));
vi.mock('@/lib/alerts/coverHoldings', () => ({ getCoverage: m.getCoverage, coverHoldings: m.coverHoldings }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: m.logEvent }));

import { GET, POST } from './route';

const post = (body: unknown) => POST(new Request('http://x/api/alerts/uncovered', { method: 'POST', body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  m.getCurrentUserId.mockResolvedValue('u1');
});

describe('/api/alerts/uncovered', () => {
  it('needs a session, and never accepts an access token', async () => {
    m.getCurrentUserId.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await post({ symbols: ['TCS'] })).status).toBe(401);
    expect(m.getCurrentUserId.mock.calls.every((c) => c.length === 0)).toBe(true);
    expect(m.coverHoldings).not.toHaveBeenCalled();
  });

  it('returns the caller’s coverage', async () => {
    m.getCoverage.mockResolvedValue({ symbols: ['TCS'] });
    expect(await (await GET()).json()).toEqual({ success: true, data: { symbols: ['TCS'] }, error: null });
    expect(m.getCoverage).toHaveBeenCalledWith('u1');
  });

  it.each([null, {}, { symbols: [] }, { symbols: 'TCS' }, { symbols: [''] }])('refuses the body %j', async (body) => {
    expect((await post(body)).status).toBe(422);
    expect(m.coverHoldings).not.toHaveBeenCalled();
  });

  it('adds for the named symbols', async () => {
    m.coverHoldings.mockResolvedValue({ status: 'done', added: ['TCS'] });
    const res = await post({ symbols: ['TCS'] });
    expect(res.status).toBe(200);
    expect(m.coverHoldings).toHaveBeenCalledWith('u1', ['TCS']);
  });

  it('answers 409 while another request is adding', async () => {
    m.coverHoldings.mockResolvedValue({ status: 'busy' });
    expect((await post({ symbols: ['TCS'] })).status).toBe(409);
  });

  it('answers a plain 500 and logs when something fails', async () => {
    m.getCoverage.mockRejectedValue(new Error('secret detail'));
    const res = await GET();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('secret');
    expect(m.logEvent).toHaveBeenCalled();
  });
});
