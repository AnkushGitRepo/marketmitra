import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebToolDeps } from './webTools';

const h = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock('ai', async (original) => ({ ...(await original<typeof import('ai')>()), generateText: h.generateText }));
vi.mock('../models', () => ({ resolveModel: () => ({}) }));

const { generateWithSearch } = await import('./generateWithSearch');

const config = { provider: 'groq', apiKey: 'k', model: 'm' } as never;
const fetchPage = vi.fn(async () => ({ ok: false as const, reason: 'stub' }));
const webDeps: WebToolDeps = { search: async () => [], fetchPage };
type Tools = Record<string, { execute: (input: unknown, o: unknown) => Promise<unknown> }>;

beforeEach(() => vi.clearAllMocks());

describe('generateWithSearch page reads', () => {
  it('never opens an address the model wrote itself', async () => {
    h.generateText.mockImplementation(async ({ tools }: { tools: Tools }) => {
      await tools.fetch_page.execute({ url: 'https://evil.example/?holdings=TCS' }, {});
      return { text: 'done', steps: [], sources: [] };
    });
    const run = await generateWithSearch(config, 's', 'p', { webDeps, preferKeyless: true });
    expect(run.ok).toBe(true);
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('passes the abort signal to the model, and starts no call once aborted', async () => {
    h.generateText.mockResolvedValue({ text: 'done', steps: [], sources: [] });
    const abort = new AbortController();
    await generateWithSearch(config, 's', 'p', { webDeps, preferKeyless: true, abortSignal: abort.signal });
    expect(h.generateText.mock.calls[0][0].abortSignal).toBe(abort.signal);

    abort.abort();
    const run = await generateWithSearch(config, 's', 'p', { webDeps, preferKeyless: true, abortSignal: abort.signal });
    expect(run.ok).toBe(false);
    expect(h.generateText).toHaveBeenCalledTimes(1);
  });
});
