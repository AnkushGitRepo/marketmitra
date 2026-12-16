import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ getCurrentUserId: vi.fn(), scoreHeadlines: vi.fn() }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: h.getCurrentUserId }));
vi.mock('@/lib/ai/decision/use', () => ({ scoreHeadlines: h.scoreHeadlines }));
vi.mock('@/lib/rateLimit', () => ({ withRateLimit: (fn: unknown) => fn }));

const { POST } = await import('./route');
const post = (body: unknown) => POST(new Request('http://x/api/insights/news-tone', { method: 'POST', body: JSON.stringify(body) }));
const item = (id: string) => ({ id, title: `Title ${id}`, summary: null });

describe('POST /api/insights/news-tone', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.getCurrentUserId.mockResolvedValue('u1');
    h.scoreHeadlines.mockResolvedValue({ ok: true, tones: [{ id: 'a', sentiment: 'positive', confidence: 0.9 }] });
  });

  it('requires a signed-in user', async () => {
    h.getCurrentUserId.mockResolvedValue(null);
    expect((await post({ items: [item('a')] })).status).toBe(401);
  });

  it('validates the body: 1 to 30 items with a title', async () => {
    expect((await post({ items: [] })).status).toBe(400);
    expect((await post({ items: Array.from({ length: 31 }, (_, i) => item(String(i))) })).status).toBe(400);
    expect((await post({ items: [{ id: 'a', title: '' }] })).status).toBe(400);
    expect((await post({})).status).toBe(400);
  });

  it('returns the tones and how many headlines were read', async () => {
    const res = await post({ items: [item('a'), item('b')] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { tones: [{ id: 'a', sentiment: 'positive', confidence: 0.9 }], requested: 2 }, error: null });
  });

  it('answers 422 with a plain message when there is no Gemini key', async () => {
    h.scoreHeadlines.mockResolvedValue({ ok: false, error: 'no_key' });
    const res = await post({ items: [item('a')] });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('no_gemini_key');
  });

  it.each([
    ['invalid_key', 502],
    ['unavailable', 502],
    ['rate_limited', 429],
    ['provider_error', 502],
  ])('maps %s to HTTP %i', async (error, status) => {
    h.scoreHeadlines.mockResolvedValue({ ok: false, error });
    expect((await post({ items: [item('a')] })).status).toBe(status);
  });
});
