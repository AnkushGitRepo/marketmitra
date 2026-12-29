import { describe, expect, it, vi } from 'vitest';
import { fetchDocument, type Fetcher } from './fetchDocument';
import { createLiveWebDeps } from './providers';
import { processStore } from './providers/health';
import { guardFetch } from './urlGuard';
import { createWebTools, type WebToolDeps } from './webTools';

// A reader who leaves must stop the web calls made for them, not only the model call (#744).

const PAGE = 'https://example.com/a';
const hit = { title: 't', url: PAGE, snippet: 's', source: 'x', date: null, readable: true };
const run = (tool: unknown, input: unknown, abortSignal: AbortSignal) =>
  (tool as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute(input, { abortSignal, toolCallId: '1', messages: [] });

describe('abort signal in the research web tools', () => {
  it('reaches the search and the page read, through the address guard', async () => {
    const search = vi.fn<WebToolDeps['search']>(async () => [hit]);
    const fetchPage = vi.fn<WebToolDeps['fetchPage']>(async () => ({ ok: false as const, reason: 'no' }));
    const { tools } = createWebTools(guardFetch({ search, fetchPage }).deps);
    const signal = new AbortController().signal;
    await run(tools.web_search, { query: 'acme case' }, signal);
    await run(tools.fetch_page, { url: PAGE }, signal);
    expect(search).toHaveBeenCalledWith('acme case', signal);
    expect(fetchPage).toHaveBeenCalledWith(PAGE, expect.any(Number), signal);
  });

  it('reaches the request our own page fetch makes', async () => {
    const signal = new AbortController().signal;
    const fetcher = vi.fn<Fetcher>(async () => new Response('gone', { status: 404 }));
    await fetchDocument(PAGE, 1000, fetcher, signal);
    expect(fetcher.mock.calls[0][2]).toMatchObject({ signal });
  });

  it('asks no provider once the reader has gone', async () => {
    const provider = { id: 'tavily' as const, search: vi.fn(), read: vi.fn() };
    const keyless = { search: vi.fn(async () => []), fetchPage: vi.fn(async () => ({ ok: false as const, reason: 'The site answered HTTP 403' })) };
    const deps = createLiveWebDeps({ keyless, providers: { search: [provider], page: [provider] }, env: {}, store: processStore });
    const gone = new AbortController();
    gone.abort();
    await deps.search('acme', gone.signal);
    await deps.fetchPage(PAGE, 1000, gone.signal);
    expect(provider.search).not.toHaveBeenCalled();
    expect(provider.read).not.toHaveBeenCalled();
    expect(keyless.search).toHaveBeenCalledWith('acme', gone.signal);
    expect(keyless.fetchPage).toHaveBeenCalledWith(PAGE, 1000, gone.signal);
  });
});
