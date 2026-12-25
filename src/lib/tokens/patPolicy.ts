// What a personal access token may reach (ADR 0119), kept free of Node-only imports so the API reference page can
// use the same rule to decide which code samples may show a token.
//
// Default deny: a token can only GET the routes listed here. A new route is closed until it is added to one of these
// lists and, for a user's own data, its GET handler passes `getCurrentUserId({ allowPat: true })` (a test keeps the
// three places in step).

/** The token owner's own data. */
export const PAT_SESSION_ROUTES = [
  '/api/holdings',
  '/api/watchlists',
  '/api/wishlists',
  '/api/alerts',
  '/api/notes',
  '/api/notifications',
  '/api/tax',
  '/api/cash',
  '/api/bullion',
  '/api/journal',
  '/api/conviction',
  '/api/what-if/scenarios',
] as const;

/** Public market and product data: listed so a script that sends its token on every call still works. */
export const PAT_PUBLIC_ROUTES = [
  '/api/search',
  '/api/search/universe',
  '/api/stock/{ticker}',
  '/api/stock/{ticker}/prices',
  '/api/stock/{ticker}/candles',
  '/api/stock/{ticker}/live',
  '/api/stock/{ticker}/sip-history',
  '/api/news',
  '/api/screener',
  '/api/screener/sip',
  '/api/screener/facets',
  '/api/screener/export',
  '/api/funds',
  '/api/funds/export',
  '/api/funds/facets',
  '/api/funds/compare',
  '/api/funds/{code}',
  '/api/funds/{code}/nav',
  '/api/funds/{code}/peers',
  '/api/markets/overview',
  '/api/commodities',
  '/api/research/themes',
  '/api/status',
  '/api/version',
  '/api/changelog',
] as const;

const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);
const ROUTES: readonly (readonly string[])[] = [...PAT_SESSION_ROUTES, ...PAT_PUBLIC_ROUTES].map((r) => r.split('/'));

/** A path value for a `{param}`. Dot segments are refused, raw or encoded, so a match cannot mean another route. */
const isValue = (segment: string): boolean => segment !== '' && !/^(\.|%2e){1,2}$/i.test(segment);

/**
 * Matches the raw path, without decoding, lower-casing or collapsing anything: a spelling that would need
 * interpreting does not match, and so is refused.
 */
export function isPatReadRoute(method: string, path: string): boolean {
  if (!READ_METHODS.has(method)) return false;
  const segments = path.replace(/\/$/, '').split('/');
  return ROUTES.some(
    (route) =>
      route.length === segments.length &&
      route.every((part, i) => (part.startsWith('{') ? isValue(segments[i]) : part === segments[i]))
  );
}
