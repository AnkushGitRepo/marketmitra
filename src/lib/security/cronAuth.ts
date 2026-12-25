// Authorisation for machine-to-machine cron endpoints that can spend an AI key or write records (code-scanning findings on #132).
// A bearer CRON_SECRET is required in every environment. There is deliberately no "open in development" path: any such path would have
// to trust something the caller controls (the Host header, NODE_ENV on a preview deployment), and this endpoint can spend a user's key.

import { bearerMatches } from './secrets';

export type CronAuth = { ok: true } | { ok: false; status: number; error: string };

export function authorizeCron(request: Request, secret: string | undefined): CronAuth {
  if (!secret) return { ok: false, status: 503, error: 'CRON_SECRET is not configured' };
  if (!bearerMatches(request.headers.get('authorization'), secret)) return { ok: false, status: 401, error: 'Unauthorized' };
  return { ok: true };
}

/**
 * Like authorizeCron, but a self-host install with no secret may run its own jobs (the Agents desk kicks its own worker, and a
 * self-hoster hits the routes by hand), but only in development: never hosted, never on Vercel (previews have VERCEL set), never in a
 * production build. Read from the operator's environment only, never from anything the caller sends.
 */
export function authorizeCronOrSelfHost(request: Request, secret: string | undefined, env: NodeJS.ProcessEnv = process.env): CronAuth {
  const selfHost = env.NEXT_PUBLIC_DEPLOYMENT_MODE !== 'hosted' && !env.VERCEL && env.NODE_ENV !== 'production';
  if (!secret && selfHost) return { ok: true };
  return authorizeCron(request, secret);
}
