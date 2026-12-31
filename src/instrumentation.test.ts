import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

  describe('with no request scope for after(), as in a route handler', () => {
    const noScope = () => {
      throw new Error('outside a request');
    };
    const symbol = Symbol.for('@vercel/request-context');
    const globals = globalThis as Record<symbol, unknown>;

    beforeEach(() => after.mockImplementationOnce(noScope));
    afterEach(() => {
      delete globals[symbol];
      vi.unstubAllEnvs();
      vi.useRealTimers();
    });

    const stuck = () => recordError.mockImplementationOnce(() => new Promise<never>(() => undefined));

    it('hands the write to the platform to keep alive, without waiting for it', async () => {
      const waitUntil = vi.fn();
      globals[symbol] = { get: () => ({ waitUntil }) };
      stuck();
      await onRequestError(new Error('boom'), request, context);
      expect(waitUntil).toHaveBeenCalledOnce();
    });

    it('waits for the write on Vercel when there is nothing to hand it to, but not for ever', async () => {
      vi.stubEnv('VERCEL', '1');
      vi.useFakeTimers();
      stuck();
      let done = false;
      const pending = Promise.resolve(onRequestError(new Error('boom'), request, context)).then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(3000);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(2000);
      await pending;
      expect(done).toBe(true);
    });

    it('does not hold the response on a server that keeps running', async () => {
      vi.stubEnv('VERCEL', '');
      stuck();
      await expect(onRequestError(new Error('boom'), request, context)).resolves.toBeUndefined();
      expect(recordError).toHaveBeenCalledOnce();
    });
  });
});
