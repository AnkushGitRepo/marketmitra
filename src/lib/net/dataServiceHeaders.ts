/** Shared header carrying the app's optional rate-limit secret to fundamentals-api (#995). */
export const APP_KEY_HEADER = 'x-marketmitra-app-key';

/** Builds request headers for server-to-server calls to fundamentals-api, attaching the app key when configured. */
export function dataServiceHeaders(
  extra: Record<string, string> = {},
  env: Readonly<Record<string, string | undefined>> = process.env
): Record<string, string> {
  const secret = env.APP_RATE_LIMIT_SECRET?.trim();
  if (!secret) return { ...extra };
  return { ...extra, [APP_KEY_HEADER]: secret };
}
