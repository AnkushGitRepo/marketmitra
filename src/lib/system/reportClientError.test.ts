import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportClientError } from './reportClientError';

afterEach(() => vi.unstubAllGlobals());

describe('reportClientError', () => {
  it('sends an error once, with the path but no query', () => {
    const fetchMock = vi.fn(async () => new Response());
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', { location: { pathname: '/news' } });
    const error = Object.assign(new TypeError('m'.repeat(900)), { digest: '42' });
    reportClientError(error, 'app');
    reportClientError(error, 'app');
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/system/client-errors');
    expect(JSON.parse(init.body as string)).toEqual({ name: 'TypeError', message: 'm'.repeat(500), path: '/news', boundary: 'app', digest: '42' });
  });

  it('never throws, whatever was thrown or however the send fails', () => {
    vi.stubGlobal('fetch', () => {
      throw new Error('offline');
    });
    vi.stubGlobal('window', { location: { pathname: '/news' } });
    expect(() => reportClientError(undefined, 'root')).not.toThrow();
  });
});
