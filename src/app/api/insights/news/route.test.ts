import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GetOrGenerateArgs, GetOrGenerateResult } from '@/lib/insights';
import type { NewsPage } from '@/lib/dashboard/newsApi';

vi.mock('@/lib/rateLimit', () => ({ withRateLimit: (handler: unknown) => handler }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'user-1' }));
vi.mock('@/lib/ai/userAiConfig', () => ({ getUserAiConfig: async () => ({ provider: 'google' }) }));
vi.mock('@/lib/ai/structuredGenerate', () => ({ generateStructuredBrief: vi.fn() }));

const getNews = vi.fn<() => Promise<NewsPage>>();
vi.mock('@/lib/dashboard/newsApi', () => ({ getNews: () => getNews() }));

const getOrGenerate = vi.fn<(args: GetOrGenerateArgs) => Promise<GetOrGenerateResult>>();
vi.mock('@/lib/insights', () => ({
  hashInput: (input: unknown) => JSON.stringify(input),
  getOrGenerate: (args: GetOrGenerateArgs) => getOrGenerate(args),
}));

const { POST } = await import('./route');

const page = (url: string): NewsPage => ({
  items: [{ url, title: 'T', summary: null, source: 'S', published_at: '2026-12-31T00:00:00Z', sentiment: 'neutral', sentiment_score: 0, symbols: [] }],
  next_cursor: null,
});

const post = () => POST(new Request('http://test/api/insights/news', { method: 'POST', body: '{}' }));

beforeEach(() => {
  getNews.mockReset();
  getOrGenerate.mockReset();
  getOrGenerate.mockResolvedValue({ ok: true, cached: true, insight: { content: 'c', model: 'm', generatedAt: new Date(0) } });
});

describe('POST /api/insights/news', () => {
  it('keeps the hour-old pulse when a new headline has arrived, so it is not paid for again', async () => {
    getNews.mockResolvedValueOnce(page('https://a.test/1')).mockResolvedValueOnce(page('https://a.test/2'));
    await post();
    await post();
    const [first, second] = getOrGenerate.mock.calls.map(([args]) => args);
    expect(second.inputHash).toBe(first.inputHash);
    expect(first.ttlMs).toBe(3_600_000);
  });
});
