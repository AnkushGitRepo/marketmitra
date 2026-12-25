// A deactivated or pending-deletion account is paused for its signed-in browser too (#738, ADR 0120). Personal access
// tokens are refused separately in `getCurrentUserId`. The session and the lookup are passed in, so this stays testable.

const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/** These spend the user's AI key or generate stored text even on a GET. */
const AI_PREFIXES: readonly string[] = ['/api/ai', '/api/insights'];

/** Always open: managing the account, taking the data out, and routes that act on no signed-in session. */
const OPEN_PREFIXES: readonly string[] = [
  '/api/settings/account',
  '/api/settings/export',
  '/api/email/unsubscribe',
  '/api/mcp',
  '/api/cron',
];

const PAUSED_MESSAGE = 'Your account is paused or being deleted, so nothing can be changed. Reactivate it in Settings first.';
const UNKNOWN_MESSAGE = 'We could not check your account just now. Nothing was changed; try again in a moment.';

const under = (path: string, prefix: string): boolean => path === prefix || path.startsWith(`${prefix}/`);

/** Whether a paused account is refused this request: every API write, and the AI routes whatever the method. */
export function blockedWhilePaused(method: string, path: string): boolean {
  if (!under(path, '/api')) return false;
  if (OPEN_PREFIXES.some((p) => under(path, p))) return false;
  return !READ_METHODS.has(method.toUpperCase()) || AI_PREFIXES.some((p) => under(path, p));
}

const refusal = (status: 423 | 503, error: string): Response => Response.json({ success: false, data: null, error }, { status });

/**
 * The response to send instead of running the route, or null to carry on. The session is read only for a request the
 * rule covers. If the account state cannot be read the request is refused: a write during an erasure cannot be undone.
 */
export async function refusePaused(
  req: { method: string; path: string },
  sessionUserId: () => Promise<string | null>,
  isPaused: (userId: string) => Promise<boolean>
): Promise<Response | null> {
  if (!blockedWhilePaused(req.method, req.path)) return null;
  const userId = await sessionUserId();
  if (!userId) return null;
  try {
    return (await isPaused(userId)) ? refusal(423, PAUSED_MESSAGE) : null;
  } catch {
    return refusal(503, UNKNOWN_MESSAGE);
  }
}
