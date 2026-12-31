import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchDocument, type Fetcher } from './fetchDocument';
import { searchWeb } from './webTools';

const extractText = vi.hoisted(() => vi.fn(async (...args: unknown[]) => (void args, { totalPages: 300, text: ['Page one'] })));
vi.mock('unpdf', () => ({ getDocumentProxy: async () => ({ numPages: 300 }), extractText }));

const pdf = () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } });

beforeEach(() => {
  vi.restoreAllMocks();
  extractText.mockClear();
  vi.unstubAllGlobals();
});

describe('fetch limits (#745)', () => {
  it('extracts only the first 25 pages of a long PDF', async () => {
    const out = await fetchDocument('https://a.com/a.pdf', 1000, (async () => pdf()) as unknown as Fetcher);
    expect((extractText.mock.calls[0][1] as { pages: number[] }).pages).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(out).toMatchObject({ ok: true, document: { truncated: true } });
  });

  it('gives all redirect hops one shared deadline', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const signals: (AbortSignal | undefined)[] = [];
    const fetcher = (async (url: string, _init: unknown, opts: { signal?: AbortSignal }) => {
      signals.push(opts.signal);
      return url.endsWith('/a') ? new Response(null, { status: 302, headers: { location: '/b' } }) : new Response('<p>Hi</p>', { headers: { 'content-type': 'text/html' } });
    }) as unknown as Fetcher;
    await fetchDocument('https://a.com/a', 100, fetcher);
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(timeout).toHaveBeenCalledWith(25_000);
    expect(signals).toHaveLength(2);
    expect(signals[0]).toBeDefined();
    expect(signals[1]).toBe(signals[0]);
  });

  it('answers with a reason when the body stops arriving', async () => {
    const body = new ReadableStream<Uint8Array>({ pull: (c) => c.error(new DOMException('slow', 'TimeoutError')) });
    const out = await fetchDocument('https://a.com/x', 100, (async () => new Response(body, { headers: { 'content-type': 'text/html' } })) as unknown as Fetcher);
    expect(out).toEqual({ ok: false, reason: 'Timed out' });
  });

  it('does not read a search page longer than the cap', async () => {
    let sent = 0;
    const endless = () => new Response(new ReadableStream<Uint8Array>({ pull: (c) => ((sent += 1), c.enqueue(new Uint8Array(500_000))) }));
    vi.stubGlobal('fetch', vi.fn(async () => endless()));
    await expect(searchWeb('tcs results')).rejects.toThrow('both search sources failed');
    expect(sent).toBeLessThan(20);
  }, 3_000);
});
