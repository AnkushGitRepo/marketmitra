import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ search: vi.fn(), text: vi.fn(), liveWebDeps: vi.fn((userId: string) => ({ for: userId })) }));
vi.mock('@/lib/ai/research/generateWithSearch', () => ({ generateWithSearch: h.search }));
vi.mock('@/lib/ai/research/webTools', () => ({ liveWebDeps: h.liveWebDeps }));
vi.mock('@/lib/ai/generate', () => ({ generateInsightText: h.text }));
vi.mock('@/lib/rag/insightContext', () => ({ retrieveInsightGrounding: vi.fn() }));
vi.mock('@/lib/dashboard/enrichedHoldings', () => ({ getEnrichedHoldings: vi.fn() }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({}));
vi.mock('@/lib/dashboard/screener', () => ({ runScreenerPage: vi.fn() }));

const { liveRunDeps } = await import('./liveDeps');
const { livePortfolioDeps } = await import('../portfolio/liveDeps');
const { liveSectorDeps } = await import('../sector/liveDeps');
const { liveCompareDeps } = await import('../compare/liveDeps');

const config = {} as never;
const signal = new AbortController().signal;
const cases = [
  ['company', liveRunDeps(config, 'u1', 'TCS', signal)],
  ['portfolio', livePortfolioDeps(config, 'u1', signal)],
  ['sector', liveSectorDeps(config, 'u1', signal)],
  ['comparison', liveCompareDeps(config, 'u1', signal)],
] as const;
const run = { ok: true, text: 't', model: 'm', searched: [], sources: [] };

beforeEach(() => {
  h.search.mockReset().mockResolvedValue(run);
  h.text.mockReset().mockResolvedValue(run);
});

describe.each(cases)('%s report model calls', (_name, deps) => {
  const generate = deps.generate as (t: object) => Promise<unknown>;

  it('count web searches against the user and stop when the reader leaves', async () => {
    await generate({ system: 's', prompt: 'p', search: { maxSearches: 1, maxPages: 1 } });
    expect(h.search.mock.calls[0][3]).toMatchObject({ webDeps: { for: 'u1' }, abortSignal: signal });
  });

  it('cancel a call that does not search too', async () => {
    await generate({ system: 's', prompt: 'p', search: null });
    expect(h.text.mock.calls[0][3]).toMatchObject({ abortSignal: signal });
  });
});
