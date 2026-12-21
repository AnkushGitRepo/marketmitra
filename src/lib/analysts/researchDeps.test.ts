import { describe, expect, it } from 'vitest';
import type { WebToolDeps } from '@/lib/ai/research/webTools';
import { collectingWebDeps } from './researchDeps';

const hit = (url: string) => ({ title: 't', url, snippet: 's', host: 'h', canOpen: true }) as never;
const base = (): WebToolDeps => ({
  search: async () => [hit('https://www.bseindia.com/a/')],
  fetchPage: async (url) => ({ ok: true, document: { url, title: 'T', text: 'body' } }) as never,
});

describe('collectingWebDeps', () => {
  it('remembers the addresses the searches returned, in a comparable form', async () => {
    const { deps, urls } = collectingWebDeps(base());
    await deps.search('acc promoter');
    expect(urls()).toEqual(['https://www.bseindia.com/a']);
  });
  it('opens only an address a search returned: a made-up or planted one is refused', async () => {
    const { deps } = collectingWebDeps(base());
    await deps.search('acc');
    expect((await deps.fetchPage('https://www.bseindia.com/a', 1000)).ok).toBe(true);
    const refused = await deps.fetchPage('https://evil.example/?d=holdings', 1000);
    expect(refused.ok).toBe(false);
  });
  it('also collects from the detailed search', async () => {
    const b: WebToolDeps = { ...base(), searchDetailed: async () => ({ hits: [hit('https://news.example/x')], notice: null }) };
    const { deps, urls } = collectingWebDeps(b);
    await deps.searchDetailed?.('q');
    expect(urls()).toEqual(['https://news.example/x']);
  });
});
