import { z } from 'zod';

// On-demand clearing of the app's cache of data-service responses (#523, ADR 0096).
//
// Every fetch the app makes to the data service (fundamentals-api) is cached by Next with a time-based
// `revalidate` (5 minutes to 24 hours). Tagging those fetches lets an admin expire a company, a resource
// or everything on demand with `revalidateTag`, instead of waiting for the timer. This module is pure:
// it only decides which tags a path gets and which tags a clear request expires.

/** The tags an admin may clear by name. `fundamentals` is the broad one: every data-service fetch carries it. */
export const DATA_CACHE_TAGS = ['fundamentals', 'indices', 'ipos', 'news', 'funds', 'screener', 'sip'] as const;
export type DataCacheTag = (typeof DATA_CACHE_TAGS)[number];

export const BROAD_TAG: DataCacheTag = 'fundamentals';

/** A listed company's symbol as the data service knows it (`M&M`, `BAJAJ-AUTO`, `TCS`). */
export const SYMBOL_PATTERN = /^[A-Z0-9&.-]{1,32}$/;

const COMPANY_PATH = /^\/companies\/([^/]+)/;

/** `fundamentals:TCS`: clears one company across every section of its page. */
export function symbolTag(symbol: string): string {
  return `${BROAD_TAG}:${symbol}`;
}

function symbolFromPath(rawSegment: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    return null;
  }
  const symbol = decoded.trim().toUpperCase();
  return SYMBOL_PATTERN.test(symbol) ? symbol : null;
}

/** The cache tags for a data-service path (query string ignored). Always includes the broad tag. */
export function tagsForDataServicePath(path: string): string[] {
  const clean = path.split(/[?#]/)[0] ?? '';

  const company = COMPANY_PATH.exec(clean);
  if (company) {
    const symbol = symbolFromPath(company[1] ?? '');
    return symbol ? [BROAD_TAG, symbolTag(symbol)] : [BROAD_TAG];
  }
  if (clean === '/indices') return [BROAD_TAG, 'indices'];
  if (clean === '/ipos' || clean.startsWith('/ipos/')) return [BROAD_TAG, 'ipos'];
  if (clean === '/news' || clean.startsWith('/news/')) return [BROAD_TAG, 'news'];
  if (clean === '/funds' || clean.startsWith('/funds/')) return [BROAD_TAG, 'funds'];
  if (clean === '/screener/sip' || clean.startsWith('/screener/sip/')) return [BROAD_TAG, 'screener', 'sip'];
  if (clean === '/screener' || clean.startsWith('/screener/')) return [BROAD_TAG, 'screener'];
  return [BROAD_TAG];
}

export interface DataServiceFetchInit {
  next: { revalidate: number; tags: string[] };
}

/** The `fetch()` init for a data-service call: the existing revalidate window plus the path's tags. */
export function dataServiceFetchInit(path: string, revalidateSeconds: number): DataServiceFetchInit {
  return { next: { revalidate: revalidateSeconds, tags: tagsForDataServicePath(path) } };
}

/** The body of `POST /api/system/revalidate`: exactly one of a symbol (the narrow, preferred clear) or a named tag. */
export const revalidateRequestSchema = z
  .strictObject({
    symbol: z
      .string()
      .trim()
      .transform((s) => s.toUpperCase())
      .pipe(z.string().regex(SYMBOL_PATTERN, 'symbol must be 1 to 32 characters of A-Z, 0-9, & . -'))
      .optional(),
    tag: z.enum(DATA_CACHE_TAGS).optional(),
  })
  .refine((v) => (v.symbol === undefined) !== (v.tag === undefined), {
    message: 'send exactly one of "symbol" or "tag"',
  });
export type RevalidateRequest = z.infer<typeof revalidateRequestSchema>;

/** The tags to expire for a validated request. */
export function tagsToExpire(request: RevalidateRequest): string[] {
  return request.symbol !== undefined ? [symbolTag(request.symbol)] : request.tag !== undefined ? [request.tag] : [];
}
