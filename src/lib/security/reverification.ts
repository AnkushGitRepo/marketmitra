// Shared Clerk step-up reverification guard (ADR 0121, #671).
// Used on destructive account actions and on creating never-expiring personal access tokens.

const NO_STORE_HEADER = 'no-store';
/** `strict`: verified in the last 10 minutes, with the second factor when the user has one. */
export const STRICT_REVERIFICATION = 'strict' as const;

/** Clerk's "verify again" response when the session has not been verified recently, else null. */
export async function requireRecentSignIn(): Promise<Response | null> {
  const { auth, reverificationErrorResponse } = await import('@clerk/nextjs/server');
  const { has } = await auth();
  if (has({ reverification: STRICT_REVERIFICATION })) return null;
  const response = reverificationErrorResponse(STRICT_REVERIFICATION);
  response.headers.set('Cache-Control', NO_STORE_HEADER);
  return response;
}
