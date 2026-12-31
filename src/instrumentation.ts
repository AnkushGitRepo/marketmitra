import type { Instrumentation } from 'next';

// Runs once when a Node server starts (Next.js instrumentation). The local analyst catch-up must not
// block startup and must not load on the edge runtime or during `next build` (ADR 0062).

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'edge') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  const { startLocalAiSchedule } = await import('@/lib/scheduler/localAiSchedule');
  startLocalAiSchedule();
}

/** How long a failing response may be held for the write, where nothing else can keep the function alive. */
const INLINE_WAIT_MS = 4000;

interface PlatformContext {
  get?: () => { waitUntil?: (work: Promise<unknown>) => void } | undefined;
}

/** Where a serverless host publishes the running request's `waitUntil`: Next's own contract, then the one `@vercel/functions` reads. */
const PLATFORM_CONTEXTS = [Symbol.for('@next/request-context'), Symbol.for('@vercel/request-context')];

/**
 * Keeps the write alive past the response. `after` works inside a render, but Next calls this hook for a route handler
 * outside its request scope, where `after` throws. A long-running server needs nothing; a function that may be frozen
 * with nobody to tell waits for the write, within a bound.
 */
async function keepAlive(work: Promise<void>): Promise<void> {
  try {
    const { after } = await import('next/server');
    after(work);
    return;
  } catch {
    // No request scope.
  }
  const globals = globalThis as unknown as Record<symbol, PlatformContext | undefined>;
  for (const symbol of PLATFORM_CONTEXTS) {
    const context = globals[symbol]?.get?.();
    if (context?.waitUntil) {
      context.waitUntil(work);
      return;
    }
  }
  if (!process.env.VERCEL) return;
  const { withTimeout } = await import('@/lib/system/timeout');
  await withTimeout(work, INLINE_WAIT_MS);
}

/** Uncaught server errors go to the event log (#1026). Only the route file and method are passed on: never the address, headers or body. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === 'edge') return;
  try {
    const { recordError, routeFromRoutePath } = await import('@/lib/system/errorReport');
    await keepAlive(
      recordError({
        source: 'error:server',
        error,
        route: routeFromRoutePath(context.routePath),
        meta: { method: request.method, type: context.routeType },
      })
    );
  } catch (err) {
    console.error('[instrumentation] could not record a request error', err instanceof Error ? err.name : 'unknown error');
  }
};
