import { cache } from 'react';
import { isHosted } from '@/lib/deployment-mode';
import { logAuthFailure } from '@/lib/security/authFailureLog';
import { parseBearer } from '@/lib/tokens/pat';

async function readAuthorization(): Promise<string | null> {
  try {
    const { headers } = await import('next/headers');
    return (await headers()).get('authorization');
  } catch {
    // Outside a request scope there is no header to read.
    return null;
  }
}

// Keyed by primitive boolean so React cache() deduplicates calls within one Server Component render
// (e.g. layout + page + helpers) while passing straight through in route handlers and tests.
const resolveCurrentUserId = cache(async (allowPat: boolean): Promise<string | null> => {
  if (!isHosted()) {
    return 'local';
  }
  // A personal access token (ADR 0053) is checked before Clerk. A malformed or unknown token
  // is a 401, never a fall-through to a browser session.
  const authorization = await readAuthorization();
  if (authorization && /^bearer\s+mm_pat_/i.test(authorization)) {
    // Default deny (ADR 0119): only the GET handlers of the listed data routes opt in, so every other
    // handler stays closed to tokens even if the proxy gate changes or is not run.
    if (!allowPat) return null;
    const token = parseBearer(authorization);
    const { resolveToken } = await import('@/lib/tokens/store');
    const userId = token ? ((await resolveToken(token))?.userId ?? null) : null;
    if (!userId) {
      logAuthFailure('token-invalid');
      return null;
    }
    // A deactivated or pending-deletion account is paused (#535): its tokens stop working until it is reactivated.
    const { isUserPaused } = await import('@/lib/account/lifecycleStore');
    return (await isUserPaused(userId)) ? null : userId;
  }
  const { auth } = await import('@clerk/nextjs/server');
  const { userId } = await auth();
  return userId;
});

// Self-host mode is "no login, single local user" (ADR 0010) — every
// self-hosted deployment's data belongs to this one fixed id. Hosted mode
// uses the real Clerk user id. Route handlers must always call this rather
// than reading Clerk directly, so the selfhost placeholder stays
// centralized in one place per ADR 0010's own guidance.
export async function getCurrentUserId(opts: { allowPat?: boolean } = {}): Promise<string | null> {
  return resolveCurrentUserId(opts.allowPat === true);
}
