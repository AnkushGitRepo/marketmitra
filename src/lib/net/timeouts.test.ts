import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATA_SERVICE_TIMEOUT_MS, LIVE_DATA_TIMEOUT_MS, timedFetch } from './timeouts';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A fetch that never answers, and fails only when its signal aborts. */
const hangingFetch = () =>
  vi.fn(
    (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        if (init?.signal?.aborted) return reject(init.signal.reason);
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      })
  );

describe('timeout budgets', () => {
  it('gives a live value less time than a read the service may have to scrape first', () => {
    expect(LIVE_DATA_TIMEOUT_MS).toBeLessThan(DATA_SERVICE_TIMEOUT_MS);
  });
});

describe('timedFetch', () => {
  it('aborts a request that does not answer in time', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    await expect(timedFetch(5)('https://x.test')).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('aborts at once when the shared deadline has already passed', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    await expect(timedFetch(60_000, AbortSignal.abort(new Error('deadline')))('https://x.test')).rejects.toThrow('deadline');
  });

  it('keeps the rest of the request as given and still honours its own signal', async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    const pending = timedFetch(60_000)('https://x.test', { headers: { a: 'b' }, signal: controller.signal });
    controller.abort(new Error('caller'));
    await expect(pending).rejects.toThrow('caller');
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({ a: 'b' });
  });
});
