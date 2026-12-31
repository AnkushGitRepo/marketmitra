import { beforeEach, describe, expect, it, vi } from 'vitest';

const recordError = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const after = vi.fn();
// The real module reaches the database driver, which refuses to load without MONGODB_URI.
vi.mock('@/lib/system/eventLog', () => ({}));
vi.mock('@/lib/system/uptimeStore', () => ({}));
vi.mock('next/server', () => ({ after }));
vi.mock('@/lib/system/errorReport', async (original) => ({ ...(await original<object>()), recordError }));

const { onRequestError } = await import('./instrumentation');

const request = { path: '/stock/TCS?secret=1', method: 'GET', headers: { cookie: 'session=abc' } };
const context = { routerKind: 'App Router', routePath: '/(app)/stock/[ticker]/page', routeType: 'render' } as Parameters<typeof onRequestError>[2];

beforeEach(() => vi.clearAllMocks());

describe('onRequestError', () => {
  it('records the route file and method only, after the response', async () => {
    const error = new Error('boom');
    await onRequestError(error, request, context);
    expect(recordError).toHaveBeenCalledWith({ source: 'error:server', error, route: '/stock/[ticker]', meta: { method: 'GET', type: 'render' } });
    expect(JSON.stringify(recordError.mock.calls)).not.toMatch(/TCS|secret|session/);
    expect(after).toHaveBeenCalledOnce();
  });

  it('still records, without throwing, when there is no request scope to defer to', async () => {
    after.mockImplementationOnce(() => {
      throw new Error('outside a request');
    });
    await expect(onRequestError(new Error('boom'), request, context)).resolves.toBeUndefined();
    expect(recordError).toHaveBeenCalledOnce();
  });
});
