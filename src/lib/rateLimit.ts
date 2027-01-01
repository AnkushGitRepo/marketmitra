// Fair-use rate limiting for the hosted instance (Phase 9 Part 2, ADR 0019).
//
// Backed by Upstash Redis (`@upstash/ratelimit` sliding window). If no
// Upstash REST credentials are configured — i.e. every self-host
// deployment, and any hosted deployment before the integration is
// provisioned — this is a **no-op pass-through**. Self-host stays
// unthrottled and full-featured (ADR 0010).
//
// Env var names: the Vercel Upstash integration injects `KV_REST_API_URL` /
// `KV_REST_API_TOKEN`; a manual / self-host setup may use the Upstash-native
// `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`. Either works.
//
// Key: the Clerk user id when signed in, else the client IP. Tiers carry
// different budgets; the numbers here are a starting point, tuned against
// real traffic later (they intentionally live in code, not an ADR).

import { isIPv6 } from 'node:net';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { getCurrentUserId } from '@/lib/currentUserId';

const REST_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REST_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

/** True when a limiter store is configured. When false, everything passes. */
export const rateLimitEnabled = Boolean(REST_URL && REST_TOKEN);

export type RateLimitTier = 'default' | 'ai' | 'report' | 'mcp' | 'testEmail' | 'export' | 'clientError' | 'accountEmail';

interface TierConfig {
  /** requests per window for a signed-in caller */
  authed: number;
  /** requests per window for an anonymous caller (by IP) */
  anon: number;
  /** sliding window */
  window: `${number} s` | `${number} m`;
}

// Starting budgets — deliberately generous for real dashboard use, tight
// for the token-spending AI routes and for anonymous callers.
const TIERS: Record<RateLimitTier, TierConfig> = {
  default: { authed: 120, anon: 30, window: '60 s' },
  ai: { authed: 15, anon: 6, window: '60 s' },
  // Multi-call 300s research reports (#744): each report triggers up to ~20 model and web-search calls.
  report: { authed: 3, anon: 1, window: '10 m' },
  mcp: { authed: 120, anon: 60, window: '60 s' },
  testEmail: { authed: 3, anon: 1, window: '60 m' },
  // A data export reads every collection the user owns (#739).
  export: { authed: 5, anon: 1, window: '60 m' },
  // Error reports from the browser (#1026): a broken page sends one or two, and each can add a row to the System log.
  clientError: { authed: 5, anon: 2, window: '60 m' },
  // Account emails (#738): scheduling and cancelling in a loop must not use up the day's email allowance for everyone.
  accountEmail: { authed: 6, anon: 1, window: '60 m' },
};

export interface RateLimitResult {
  ok: boolean;
  limit: number;
  remaining: number;
  /** epoch ms when the window resets */
  reset: number;
}

const PASS: RateLimitResult = { ok: true, limit: 0, remaining: 0, reset: 0 };

let redis: Redis | null = null;
const limiters = new Map<string, Ratelimit>();

function getRedis(): Redis {
  redis ??= new Redis({ url: REST_URL!, token: REST_TOKEN! });
  return redis;
}

/** Live connectivity check for the system status page — a cheap round trip
 * against the same store the limiter uses. Throws if unreachable/misconfigured;
 * callers (src/lib/system/health.ts) are responsible for catching. */
export async function pingRedis(): Promise<void> {
  if (!rateLimitEnabled) throw new Error('Rate limiting is not configured');
  await getRedis().get('mm:health:ping');
}

function getLimiter(tier: RateLimitTier, authed: boolean): Ratelimit {
  const key = `${tier}:${authed ? 'authed' : 'anon'}`;
  const existing = limiters.get(key);
  if (existing) return existing;

  const cfg = TIERS[tier];
  const limit = authed ? cfg.authed : cfg.anon;
  const rl = new Ratelimit({
    redis: getRedis(),
    limiter: Ratelimit.slidingWindow(limit, cfg.window),
    prefix: `mm:rl:${key}`,
    analytics: false,
  });
  limiters.set(key, rl);
  return rl;
}

/** An IPv6 caller is given a whole /64 by its provider and can change the rest at will, so the budget is kept per /64. */
function ipKey(ip: string): string {
  const address = ip.split('%')[0];
  if (!isIPv6(address)) return ip;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped) return mapped[1];
  const [head = '', tail] = address.split('::');
  const left = head.split(':').filter(Boolean);
  // A trailing dotted IPv4 part stands for two groups.
  const right = (tail ?? '').split(':').filter(Boolean).flatMap((g) => (g.includes('.') ? ['0', '0'] : [g]));
  const zeros = tail === undefined ? [] : Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0');
  const prefix = [...left, ...zeros, ...right].slice(0, 4).map((g) => parseInt(g, 16).toString(16));
  return `${prefix.join(':')}::/64`;
}

/** The caller's IP for rate limiting. `x-vercel-forwarded-for` / `x-real-ip` are written by Vercel's edge and cannot be forged, but
 * only there: anywhere else a client can send them, so they are read only when the platform marks the process (`VERCEL`). Off
 * Vercel the last `x-forwarded-for` hop is used, the address the nearest proxy saw, because a client can only prepend to the left.
 * With no usable header every caller shares one `unknown-ip` bucket, which is the safe side of a spoof. */
function clientIp(req: Request): string {
  if (process.env.VERCEL) {
    const trusted = req.headers.get('x-vercel-forwarded-for') || req.headers.get('x-real-ip');
    if (trusted?.trim()) return trusted.split(',')[0].trim();
  }
  const hops = req.headers.get('x-forwarded-for')?.split(',').map((h) => h.trim()).filter(Boolean) ?? [];
  return hops.at(-1) ?? 'unknown-ip';
}

/**
 * Check (and consume) one unit of the caller's budget for `tier`.
 * Returns `{ ok: true, ... }` unchanged when rate limiting is disabled.
 *
 * Pass `opts.userId` when the caller already has it (e.g. middleware, which
 * gets it from Clerk's callback); otherwise it is resolved here.
 * `opts.userId === null` means "known anonymous, skip the lookup".
 */
let limiterFailureReported = false;
let limiterReportedAt: number | null = null;
/** A store that keeps failing and recovering must not write an entry on every flip. */
const LIMITER_REPORT_COOLDOWN_MS = 10 * 60_000;

/** Writes one System-log entry per outage of the limiter store, and no more than one per cooldown, so "rate limiting is off" is
 * visible without flooding the log. */
function reportLimiterFailure(error: unknown): void {
  if (limiterFailureReported) return;
  const now = Date.now();
  if (limiterReportedAt !== null && now - limiterReportedAt < LIMITER_REPORT_COOLDOWN_MS) return;
  limiterFailureReported = true;
  limiterReportedAt = now;
  void import('@/lib/system/eventLog')
    .then(({ logEvent }) =>
      logEvent({
        level: 'warn',
        source: 'rate-limit',
        message: 'Rate limit store failed; requests are passing unlimited until it recovers',
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
    )
    // Logging is best effort: a missing database setting must never turn into an unhandled rejection on a request.
    .catch(() => undefined);
}

export async function checkRateLimit(
  req: Request,
  tier: RateLimitTier = 'default',
  opts: { userId?: string | null; /** Key by IP but at the signed-in rate: the pre-validation guard for bearer tokens. */ ipAtAuthedRate?: boolean } = {}
): Promise<RateLimitResult> {
  if (!rateLimitEnabled) return PASS;

  let userId: string | null;
  if ('userId' in opts) {
    userId = opts.userId ?? null;
  } else {
    try {
      userId = await getCurrentUserId();
    } catch {
      userId = null;
    }
  }
  // `getCurrentUserId()` returns the literal 'local' only in self-host, where
  // `rateLimitEnabled` is already false — so here a value means a real user.
  const ipAtAuthedRate = opts.ipAtAuthedRate === true;
  const authed = ipAtAuthedRate || Boolean(userId && userId !== 'local');
  const key = ipAtAuthedRate ? `pip:${ipKey(clientIp(req))}` : authed ? `u:${userId}` : `ip:${ipKey(clientIp(req))}`;

  try {
    const r = await getLimiter(tier, authed).limit(key);
    // A slow store does not throw: after its time limit the library lets the request through and says why (#726).
    if (r.reason === 'timeout') {
      reportLimiterFailure(new Error('The rate limit store did not answer in time'));
      return PASS;
    }
    limiterFailureReported = false;
    return { ok: r.success, limit: r.limit, remaining: r.remaining, reset: r.reset };
  } catch (error) {
    // A limiter/store failure must not take the endpoint down — fail open, but say so once so it is not silent.
    reportLimiterFailure(error);
    return PASS;
  }
}

/** Standard headers to attach to any response covered by a limiter. */
export function rateLimitHeaders(r: RateLimitResult): Record<string, string> {
  if (!r.limit) return {};
  return {
    'RateLimit-Limit': String(r.limit),
    'RateLimit-Remaining': String(Math.max(0, r.remaining)),
    'RateLimit-Reset': String(Math.max(0, Math.ceil((r.reset - Date.now()) / 1000))),
  };
}

/** The 429 body + headers for a rejected request. */
export function rateLimitResponse(r: RateLimitResult): Response {
  const retryAfter = Math.max(1, Math.ceil((r.reset - Date.now()) / 1000));
  return new Response(
    JSON.stringify({
      success: false,
      data: null,
      error: 'Rate limit exceeded. Slow down and try again shortly.',
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(retryAfter),
        ...rateLimitHeaders(r),
      },
    }
  );
}

type RouteHandler = (req: Request, ctx?: unknown) => Promise<Response> | Response;

/**
 * Wrap a route handler so every call first passes `tier`'s budget. On a
 * rejection it returns the 429 without invoking the handler; otherwise it
 * runs the handler and adds `RateLimit-*` headers to its response.
 */
export function withRateLimit(handler: RouteHandler, tier: RateLimitTier = 'default'): RouteHandler {
  return async (req, ctx) => {
    const r = await checkRateLimit(req, tier);
    if (!r.ok) return rateLimitResponse(r);
    const res = await handler(req, ctx);
    const extra = rateLimitHeaders(r);
    for (const [k, v] of Object.entries(extra)) res.headers.set(k, v);
    return res;
  };
}
