import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchPdfText, readPdfText } = await import('./pdfTextClient');

const okJson = (body: unknown) => ({ ok: true, json: async () => body }) as Response;

beforeEach(() => {
  vi.stubEnv('IPO_INGEST_TOKEN', 'tok');
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('fetchPdfText', () => {
  it('returns null when no IPO_INGEST_TOKEN is set', async () => {
    vi.stubEnv('IPO_INGEST_TOKEN', '');
    expect(await fetchPdfText('https://x/a.pdf')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('POSTs the url with a bearer token and maps the response', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      okJson({ text: 'hello', page_count: 3, bytes: 42 })
    );
    const out = await fetchPdfText('https://x/a.pdf', { maxPages: 50 });
    expect(out).toEqual({ text: 'hello', pageCount: 3, bytes: 42 });

    const [url, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(url)).toContain('/documents/extract-text');
    expect(init.method).toBe('POST');
    expect(init.headers.authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body)).toEqual({ url: 'https://x/a.pdf', max_pages: 50 });
  });

  it('returns null on a non-OK response', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false } as Response);
    expect(await fetchPdfText('https://x/a.pdf')).toBeNull();
  });

  it('returns null when the body has no text', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okJson({ page_count: 0 }));
    expect(await fetchPdfText('https://x/a.pdf')).toBeNull();
  });

  it('returns null when fetch throws', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('network'));
    expect(await fetchPdfText('https://x/a.pdf')).toBeNull();
  });
});

describe('readPdfText', () => {
  const respond = (value: unknown) => (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(value);

  it('says unreadable when the service refuses the document', async () => {
    respond({ ok: false, status: 422 } as Response);
    expect(await readPdfText('https://x/a.pdf')).toEqual({ status: 'unreadable' });
  });

  it('says unreadable when the document has no text', async () => {
    respond(okJson({ text: '  ', page_count: 0 }));
    expect(await readPdfText('https://x/a.pdf')).toEqual({ status: 'unreadable' });
  });

  it('says unavailable for a service failure, a network failure or a missing token', async () => {
    respond({ ok: false, status: 503 } as Response);
    expect(await readPdfText('https://x/a.pdf')).toEqual({ status: 'unavailable' });
    (fetch as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('timeout'));
    expect(await readPdfText('https://x/a.pdf')).toEqual({ status: 'unavailable' });
    vi.stubEnv('IPO_INGEST_TOKEN', '');
    expect(await readPdfText('https://x/a.pdf')).toEqual({ status: 'unavailable' });
  });
});
