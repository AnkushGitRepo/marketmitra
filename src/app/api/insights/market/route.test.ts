import { describe, expect, it, vi } from 'vitest';

type Generate = (req: { allowedTickers?: ReadonlySet<string> }) => Promise<{ content: string; model: string }>;
const generate = vi.fn<Generate>(async () => ({ content: '{}', model: 'm' }));

vi.mock('@/lib/rateLimit', () => ({ withRateLimit: (handler: unknown) => handler }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'local' }));
vi.mock('@/lib/ai/userAiConfig', () => ({ getUserAiConfig: async () => ({ provider: 'google' }) }));
vi.mock('@/lib/ai/structuredGenerate', () => ({ generateStructuredBrief: generate }));
vi.mock('@/lib/insights', () => ({
  hashInput: () => 'h',
  getRecentInsight: async () => null,
  getOrGenerate: async (o: { generate: () => Promise<unknown> }) => ({ ok: true, insight: await o.generate(), cached: false }),
}));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ getIndices: async () => [{ name: 'NIFTY 50', change_pct: '1' }] }));
vi.mock('@/lib/dashboard/newsApi', () => ({ getNews: async () => ({ items: [] }) }));
vi.mock('@/lib/markets/marketOverview', () => ({ getMarketOverview: async () => ({ breadth: null, sectors: [] }) }));

const { POST } = await import('./route');

describe('POST /api/insights/market', () => {
  it('allows no ticker tags, since the market facts name no stock', async () => {
    await POST(new Request('http://localhost/api/insights/market', { method: 'POST' }));
    expect(generate.mock.calls[0]?.[0].allowedTickers).toEqual(new Set());
  });
});
