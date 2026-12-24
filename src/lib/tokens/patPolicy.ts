// The path policy for personal access tokens (ADR 0053), kept free of Node-only imports so the API
// reference page can use the same rule to decide which code samples may show a token.

/** Never reachable with a token, whatever its scope. Mirrors Mitra's deny-list (ADR 0036) plus token management. */
export const PAT_BLOCKED_PREFIXES: readonly string[] = [
  '/api/settings', // stored AI key, channels, token management, account deletion, data export
  '/api/cron',
  '/api/advisor',
  '/api/system', // operator routes only: logs, users, costs, email tests, cache clearing (#523); a token has no business here
];

/** Lower-cased, decoded, de-duplicated slashes, no trailing slash; null when it cannot be read safely. */
function normalizePath(path: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  // A '%' left after one decode means double encoding; refuse rather than guess.
  if (decoded.includes('%')) return null;
  const collapsed = decoded.toLowerCase().replace(/\/{2,}/g, '/');
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;
}

/** Fails closed: a path that cannot be normalised is treated as blocked. */
export function isPatBlockedPath(path: string): boolean {
  const p = normalizePath(path);
  if (p === null) return true;
  return PAT_BLOCKED_PREFIXES.some((b) => p === b || p.startsWith(`${b}/`));
}
