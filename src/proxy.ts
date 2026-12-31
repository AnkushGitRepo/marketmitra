import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { isHosted } from '@/lib/deployment-mode';
import { refusePaused } from '@/lib/account/pausedGate';
import { apiError } from '@/lib/http/apiError';
import { logAuthFailure } from '@/lib/security/authFailureLog';
import { isCrossSiteWrite } from '@/lib/security/csrf';
import { isAllowedSelfHostName } from '@/lib/security/hostGuard';
import { checkPatRequest } from '@/lib/tokens/pat';
import { checkRateLimit, rateLimitResponse, rateLimitHeaders } from '@/lib/rateLimit';

// App pages live at the top level (see src/lib/routes.ts); keep this list in sync (a test enforces it).
const isProtectedRoute = createRouteMatcher([
  '/dashboard(.*)',
  '/portfolio(.*)',
  '/markets(.*)',
  '/screener(.*)',
  '/funds(.*)',
  '/ipos(.*)',
  '/news(.*)',
  '/research(.*)',
  '/agents(.*)',
  '/notes(.*)',
  '/alerts(.*)',
  '/mitra(.*)',
  '/mitra-activity(.*)',
  '/advisor(.*)',
  '/settings(.*)',
  '/system(.*)',
  '/stock(.*)',
  '/index(.*)',
  '/api-docs(.*)',
  // First-run wizard (ADR 0075): lives outside (app)/ so it renders without the app shell.
  '/onboarding(.*)',
]);

// API routes covered by the shared `default` rate-limit tier. Excluded:
//   - /api/mcp*      — governed by the stricter/public `mcp` tier in its own route
//   - /api/insights* and /api/ai* — governed by the low `ai` tier in their handlers
//   - /api/cron*     — already bearer-token guarded, machine-to-machine
const isDefaultRateLimited = createRouteMatcher(['/api/(.*)']);
const isRateLimitExempt = createRouteMatcher([
  '/api/mcp(.*)',
  '/api/insights(.*)',
  '/api/ai(.*)',
  '/api/cron(.*)',
]);

/** A paused account's signed-in browser may read, but not write or use AI (ADR 0120). */
function pausedRefusal(req: NextRequest, sessionUserId: () => Promise<string | null>) {
  return refusePaused({ method: req.method, path: req.nextUrl.pathname }, sessionUserId, async (userId) => {
    // Imported here so a request the rule does not cover never loads the database driver.
    const { isUserPaused } = await import('@/lib/account/lifecycleStore');
    return isUserPaused(userId);
  });
}

// Only wraps the request in Clerk's middleware when running in hosted mode —
// in selfhost mode every request passes through untouched, so the app pages are
// open directly with no login (and nothing is rate limited).
const hostedProxy = clerkMiddleware(async (auth, req) => {
  // Rate-limited API routes are never app pages, so handle them and return.
  if (isDefaultRateLimited(req) && !isRateLimitExempt(req)) {
    // A personal access token is rate limited per token (same tier), not per IP.
    // Check it before calling Clerk auth() so token requests never pay for a session lookup.
    const pat = patDecision(req);
    if (pat.kind === 'allow') {
      // Any well-formed token string gets its own bucket, so guard by IP first: random tokens must not
      // be a way around the limit or a free path to a database lookup per request.
      const ipResult = await checkRateLimit(req, 'default', { userId: null, ipAtAuthedRate: true });
      if (!ipResult.ok) return rateLimitResponse(ipResult);
      const result = await checkRateLimit(req, 'default', { userId: pat.rateKey });
      if (!result.ok) return rateLimitResponse(result);
      const res = NextResponse.next();
      for (const [k, v] of Object.entries(rateLimitHeaders(result))) res.headers.set(k, v);
      return res;
    }
    const { userId } = await auth();
    const result = await checkRateLimit(req, 'default', { userId });
    if (!result.ok) return rateLimitResponse(result);
    const refused = await pausedRefusal(req, async () => userId);
    if (refused) return refused;
    const res = NextResponse.next();
    for (const [k, v] of Object.entries(rateLimitHeaders(result))) res.headers.set(k, v);
    return res;
  }

  // The rate-limit-exempt API routes (AI among them) still follow the paused rule.
  const refused = await pausedRefusal(req, async () => (await auth()).userId);
  if (refused) return refused;

  if (isProtectedRoute(req)) {
    await auth.protect();
  }
});

const isMcpRoute = createRouteMatcher(['/api/mcp(.*)']);

function patDecision(req: NextRequest) {
  return checkPatRequest({
    method: req.method,
    path: req.nextUrl.pathname,
    authorization: req.headers.get('authorization'),
  });
}

export default function proxy(req: NextRequest, event: NextFetchEvent) {
  // DNS rebinding (ADR 0117): a self-hosted install has no login, so it only answers to names it knows.
  // Vercel routes by domain itself.
  if (!isHosted() && !process.env.VERCEL && !isAllowedSelfHostName(req.headers.get('host'), process.env)) {
    return apiError(403, 'Unrecognised Host. Add this hostname to SELF_HOST_ALLOWED_HOSTS and restart MarketMitra.');
  }

  // CSRF: refuse state-changing API calls a browser makes from another site.
  // (MCP is anonymous and meant to be callable from any client, so it's exempt.)
  if (
    isDefaultRateLimited(req) &&
    !isMcpRoute(req) &&
    isCrossSiteWrite({
      method: req.method,
      origin: req.headers.get('origin'),
      host: req.headers.get('host'),
      secFetchSite: req.headers.get('sec-fetch-site'),
    })
  ) {
    logAuthFailure('cross-site', { method: req.method, path: req.nextUrl.pathname });
    return apiError(403, 'Cross-site request blocked');
  }

  if (!isHosted()) {
    return NextResponse.next();
  }
  // Personal access tokens (ADR 0119): default deny by method and path here; the database check is in getCurrentUserId.
  const pat = patDecision(req);
  if (pat.kind === 'deny') {
    logAuthFailure('token-route', { method: req.method, path: req.nextUrl.pathname });
    return apiError(pat.status, pat.error);
  }
  return hostedProxy(req, event);
}

// Clerk's middleware only runs where auth matters. Public marketing pages ('/',
// /privacy, /terms, /status) are deliberately excluded: on a Clerk dev instance
// the middleware bounces first-time visitors through a handshake redirect
// (~1.6 s of wasted navigation), and those pages need no session.
export const config = {
  matcher: [
    '/dashboard/:path*',
    '/portfolio/:path*',
    '/markets/:path*',
    '/screener/:path*',
    '/funds/:path*',
    '/ipos/:path*',
    '/news/:path*',
    '/research/:path*',
    '/agents/:path*',
    '/notes/:path*',
    '/alerts/:path*',
    '/mitra/:path*',
    '/mitra-activity/:path*',
    '/advisor/:path*',
    '/settings/:path*',
    '/system/:path*',
    '/stock/:path*',
    '/index/:path*',
    '/api-docs/:path*',
    '/onboarding/:path*',
    '/api/:path*',
    '/trpc/:path*',
    '/__clerk/:path*',
  ],
};
