import type { Instrumentation } from 'next';

// Runs once when a Node server starts (Next.js instrumentation). The local analyst catch-up must not
// block startup and must not load on the edge runtime or during `next build` (ADR 0062).

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'edge') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  const { startLocalAiSchedule } = await import('@/lib/scheduler/localAiSchedule');
  startLocalAiSchedule();
}

/** A deferred write that cannot be deferred may hold the error response this long and no longer. */
const INLINE_WAIT_MS = 1000;

/** Uncaught server errors go to the event log (#1026). Only the route file and method are passed on: never the address, headers or body. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === 'edge') return;
  try {
    const { recordError, routeFromRoutePath } = await import('@/lib/system/errorReport');
    const work = recordError({
      source: 'error:server',
      error,
      route: routeFromRoutePath(context.routePath),
      meta: { method: request.method, type: context.routeType },
    });
    try {
      const { after } = await import('next/server');
      after(work);
    } catch {
      const { withTimeout } = await import('@/lib/system/timeout');
      await withTimeout(work, INLINE_WAIT_MS);
    }
  } catch (err) {
    console.error('[instrumentation] could not record a request error', err instanceof Error ? err.name : 'unknown error');
  }
};
